import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:pointycastle/export.dart';

import 'ts_audio_merger.dart';

/// One quality of a master playlist.
class HlsVariant {
  const HlsVariant(this.height, this.bandwidth, this.uri);

  final int height;
  final int bandwidth;
  final Uri uri;
}

/// One media segment of an HLS playlist.
@visibleForTesting
class HlsSegment {
  HlsSegment(this.uri, {this.keyUri, this.iv, required this.sequence});

  final Uri uri;

  /// AES-128 key location, when the segment is encrypted.
  final Uri? keyUri;

  /// Explicit IV from `#EXT-X-KEY`; otherwise the sequence number is used.
  final Uint8List? iv;
  final int sequence;
}

/// A parsed media playlist: an optional fMP4 init segment plus segments.
@visibleForTesting
class HlsMediaPlaylist {
  HlsMediaPlaylist(this.initSegment, this.segments);

  final Uri? initSegment;
  final List<HlsSegment> segments;
}

/// Downloads an HLS stream into a single file by concatenating its segments.
///
/// MPEG-TS segments (and fMP4 segments after their init segment) can be
/// joined byte for byte into a playable file, so no remuxing is needed.
/// Audio from a separate playlist is merged into each MPEG-TS segment.
///
/// An unfinished download stays in `<output>.part`, with how far it got in
/// `<output>.part.json`, and the next attempt continues from there.
class HlsDownloader {
  HlsDownloader(this._dio);

  final Dio _dio;

  /// Segments fetched at the same time. Each segment is its own request, so
  /// fetching several at once hides per-request latency; they are still
  /// written to the file in order.
  static const _parallelSegments = 6;

  /// How long a request may go without receiving anything before it's retried.
  static const _stallTimeout = Duration(seconds: 15);

  /// Finished segments between two saves of the progress file.
  static const _saveEvery = 10;

  static File _partFile(String outputPath) => File('$outputPath.part');
  static File _stateFile(String outputPath) => File('$outputPath.part.json');

  /// Deletes what an unfinished download of [outputPath] left behind.
  static Future<void> deletePartial(String outputPath) async {
    for (final file in [_partFile(outputPath), _stateFile(outputPath)]) {
      if (await file.exists()) await file.delete();
    }
  }

  /// [audioLanguage] ('ja' or 'en') picks the audio when the stream has
  /// several; without a match it's the stream's default.
  Future<void> download({
    required String playlistUrl,
    required String outputPath,
    required Map<String, String> headers,
    String? audioLanguage,
    CancelToken? cancelToken,
    void Function(int done, int total, int bytes)? onProgress,
  }) async {
    var mediaUri = Uri.parse(playlistUrl);
    var playlist = await _getText(mediaUri, headers, cancelToken);

    Uri? audioUri;
    if (playlist.contains('#EXT-X-STREAM-INF')) {
      final master = playlist, masterUri = mediaUri;
      mediaUri = bestVariant(master, masterUri);
      audioUri = separateAudio(master, masterUri, mediaUri, audioLanguage);
      playlist = await _getText(mediaUri, headers, cancelToken);
    }

    final media = parseMediaPlaylist(playlist, mediaUri);
    if (media.segments.isEmpty) {
      throw const FormatException('HLS playlist has no segments');
    }

    final segments = media.segments;
    var audioSegments = const <HlsSegment>[];
    var audioId = '';
    if (audioUri != null) {
      final audioPlaylist = await _getText(audioUri, headers, cancelToken);
      final audio = parseMediaPlaylist(audioPlaylist, audioUri);
      if (media.initSegment != null ||
          audio.initSegment != null ||
          !_lineUp(playlist, audioPlaylist)) {
        // Better no file than one without sound.
        throw const FormatException('Unsupported separate audio stream');
      }
      audioSegments = audio.segments;
      // Languages share segment names; their folder tells them apart.
      audioId = audioUri.pathSegments.reversed.take(2).join('/');
    }
    final partFile = _partFile(outputPath);
    final stateFile = _stateFile(outputPath);
    final fingerprint = _fingerprint(media, playlist, audioId);
    final saved = await _savedProgress(partFile, stateFile, fingerprint);
    var done = saved?.segments ?? 0;
    var bytes = saved?.bytes ?? 0;

    final out = await partFile.open(mode: FileMode.append);
    // Futures, so segments sharing a key fetch it once even when in parallel.
    final keys = <Uri, Future<Uint8List>>{};

    Future<void> saveProgress() async {
      await out.flush();
      await stateFile.writeAsString(jsonEncode(
          {'fingerprint': fingerprint, 'segments': done, 'bytes': bytes}));
    }

    Future<Uint8List> fetch(HlsSegment segment) async {
      final data = await _getBytes(segment.uri, headers, cancelToken);
      if (segment.keyUri == null) return data;
      final key = await (keys[segment.keyUri!] ??=
          _getBytes(segment.keyUri!, headers, cancelToken));
      return decryptSegment(data, key, segment.iv ?? sequenceIv(segment.sequence));
    }

    // Capture each result or error, so a failure doesn't surface as an
    // unhandled error from the other requests still in flight.
    Future<Uint8List> fetchWithAudio(int index) async {
      if (index >= audioSegments.length) return fetch(segments[index]);
      final parts = await Future.wait(
          [fetch(segments[index]), fetch(audioSegments[index])]);
      return TsAudioMerger.merge(parts[0], parts[1]);
    }

    Future<({Uint8List? data, Object? error, StackTrace? stack})> settle(
            int index) =>
        fetchWithAudio(index).then(
          (data) => (data: data, error: null, stack: null),
          onError: (Object e, StackTrace s) => (data: null, error: e, stack: s),
        );

    try {
      await out.truncate(bytes);
      await out.setPosition(bytes);
      if (done > 0) onProgress?.call(done, segments.length, bytes);

      if (media.initSegment != null && done == 0) {
        final init = await _getBytes(media.initSegment!, headers, cancelToken);
        await out.writeFrom(init);
        bytes += init.length;
      }

      final inFlight =
          <Future<({Uint8List? data, Object? error, StackTrace? stack})>>[];
      var next = done;
      while (done < segments.length) {
        while (next < segments.length && inFlight.length < _parallelSegments) {
          inFlight.add(settle(next++));
        }

        final result = await inFlight.removeAt(0);
        if (result.error != null) {
          Error.throwWithStackTrace(result.error!, result.stack!);
        }

        await out.writeFrom(result.data!);
        bytes += result.data!.length;
        done++;
        if (done % _saveEvery == 0) await saveProgress();
        onProgress?.call(done, segments.length, bytes);
      }

      await out.flush();
      await out.close();
      await partFile.rename(outputPath);
      if (await stateFile.exists()) await stateFile.delete();
    } catch (_) {
      // Keep the finished segments for the next attempt.
      try {
        if (done > 0) await saveProgress();
        await out.close();
        if (done == 0) await deletePartial(outputPath);
      } on FileSystemException catch (e) {
        debugPrint('Could not save download progress: $e');
      }
      rethrow;
    }
  }

  /// Identifies a playlist's content, so a partial file is only continued
  /// with the same segments. Leaves out hosts and queries, which change when
  /// the stream is looked up again.
  static String _fingerprint(
      HlsMediaPlaylist media, String playlist, String audioId) {
    String name(Uri uri) =>
        uri.pathSegments.isEmpty ? '' : uri.pathSegments.last;
    final durations = RegExp(r'#EXTINF:([\d.]+)')
        .allMatches(playlist)
        .map((m) => m.group(1))
        .join(',');
    final digest = SHA256Digest().process(utf8.encode([
      media.segments.length,
      durations,
      for (final s in media.segments) name(s.uri),
      if (audioId.isNotEmpty) audioId,
    ].join('|')));
    return base64.encode(digest);
  }

  static Future<({int segments, int bytes})?> _savedProgress(
      File part, File state, String fingerprint) async {
    try {
      if (!await part.exists() || !await state.exists()) return null;
      final json = jsonDecode(await state.readAsString()) as Map;
      final segments = json['segments'] as int, bytes = json['bytes'] as int;
      if (json['fingerprint'] != fingerprint ||
          segments <= 0 ||
          await part.length() < bytes) {
        return null;
      }
      return (segments: segments, bytes: bytes);
    } catch (e) {
      debugPrint('Starting over, saved progress is unreadable: $e');
      return null;
    }
  }

  /// The qualities in a master playlist, from high to low. Empty if it's not
  /// a master playlist, or if the audio is separate and a single quality
  /// would play without sound.
  static List<HlsVariant> variants(String master, Uri masterUri) {
    if (RegExp(r'#EXT-X-MEDIA:.*TYPE=AUDIO.*URI=').hasMatch(master)) {
      return const [];
    }
    final byHeight = <int, HlsVariant>{};
    final lines = master.split('\n').map((l) => l.trim()).toList();
    for (var i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
      int? number(String pattern) =>
          int.tryParse(RegExp(pattern).firstMatch(lines[i])?.group(1) ?? '');
      final height = number(r'RESOLUTION=\d+x(\d+)');
      final bandwidth = number(r'[:,]BANDWIDTH=(\d+)') ?? 0;
      final uri = lines.skip(i + 1).firstWhere(
          (l) => l.isNotEmpty && !l.startsWith('#'),
          orElse: () => '');
      if (height == null || uri.isEmpty) continue;
      final known = byHeight[height];
      if (known == null || bandwidth > known.bandwidth) {
        byHeight[height] =
            HlsVariant(height, bandwidth, masterUri.resolve(uri));
      }
    }
    return byHeight.values.toList()
      ..sort((a, b) => b.height.compareTo(a.height));
  }

  /// The separate audio playlist that goes with [variant], or null if its
  /// audio is part of the video.
  @visibleForTesting
  static Uri? separateAudio(
      String master, Uri masterUri, Uri variant, String? language) {
    final lines = master
        .split('\n')
        .map((l) => l.trim())
        .where((l) => l.isNotEmpty)
        .toList();
    String? group;
    for (var i = 0; i < lines.length - 1; i++) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF') &&
          masterUri.resolve(lines[i + 1]) == variant) {
        group = _attribute(lines[i], 'AUDIO');
        break;
      }
    }
    if (group == null) return null;
    final tracks = lines
        .where((l) =>
            l.startsWith('#EXT-X-MEDIA:') &&
            _attribute(l, 'TYPE') == 'AUDIO' &&
            _attribute(l, 'GROUP-ID') == group)
        .toList();
    if (tracks.isEmpty) return null;
    // "ja" also matches "jpn" and "ja-JP".
    bool inLanguage(String track) =>
        language != null &&
        (_attribute(track, 'LANGUAGE') ?? '')
            .toLowerCase()
            .startsWith(language == 'ja' ? RegExp('ja|jp') : RegExp(language));
    final track = tracks.firstWhere(inLanguage,
        orElse: () => tracks.firstWhere(
            (t) => _attribute(t, 'DEFAULT') == 'YES',
            orElse: () => tracks.first));
    final uri = _attribute(track, 'URI');
    return uri == null ? null : masterUri.resolve(uri);
  }

  /// Whether the segments of two playlists cover the same stretches of time,
  /// so they can be merged one by one.
  static bool _lineUp(String video, String audio) {
    List<double> durations(String playlist) => [
          for (final m in RegExp(r'#EXTINF:([\d.]+)').allMatches(playlist))
            double.parse(m.group(1)!),
        ];
    final v = durations(video), a = durations(audio);
    if ((v.length - a.length).abs() > 1) return false;
    var drift = 0.0;
    for (var i = 0; i < v.length - 1 && i < a.length - 1; i++) {
      drift += v[i] - a[i];
      if (drift.abs() > 2) return false;
    }
    return true;
  }

  /// Picks the highest-bandwidth variant of a master playlist.
  @visibleForTesting
  static Uri bestVariant(String master, Uri masterUri) {
    final lines = master.split('\n').map((l) => l.trim()).toList();
    Uri? best;
    var bestBandwidth = -1;
    for (var i = 0; i < lines.length - 1; i++) {
      if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
      final bandwidth = int.tryParse(
              RegExp(r'BANDWIDTH=(\d+)').firstMatch(lines[i])?.group(1) ?? '') ??
          0;
      final uriLine = lines.skip(i + 1).firstWhere(
          (l) => l.isNotEmpty && !l.startsWith('#'),
          orElse: () => '');
      if (uriLine.isEmpty) continue;
      if (bandwidth > bestBandwidth) {
        bestBandwidth = bandwidth;
        best = masterUri.resolve(uriLine);
      }
    }
    if (best == null) {
      throw const FormatException('HLS master playlist has no variants');
    }
    return best;
  }

  @visibleForTesting
  static HlsMediaPlaylist parseMediaPlaylist(String playlist, Uri playlistUri) {
    if (playlist.contains('#EXT-X-BYTERANGE')) {
      throw const FormatException('Byte-range HLS playlists are not supported');
    }

    Uri? initSegment;
    Uri? keyUri;
    Uint8List? iv;
    var sequence = 0;
    final segments = <HlsSegment>[];

    for (final raw in playlist.split('\n')) {
      final line = raw.trim();
      if (line.isEmpty) continue;

      if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
        sequence = int.tryParse(line.split(':').last) ?? 0;
      } else if (line.startsWith('#EXT-X-MAP:')) {
        final uri = _attribute(line, 'URI');
        if (uri != null) initSegment = playlistUri.resolve(uri);
      } else if (line.startsWith('#EXT-X-KEY:')) {
        final method = _attribute(line, 'METHOD');
        if (method == 'NONE') {
          keyUri = null;
          iv = null;
        } else if (method == 'AES-128') {
          final uri = _attribute(line, 'URI');
          keyUri = uri == null ? null : playlistUri.resolve(uri);
          final ivHex = _attribute(line, 'IV');
          iv = ivHex == null ? null : _hexToBytes(ivHex);
        } else {
          throw FormatException('Unsupported HLS encryption: $method');
        }
      } else if (!line.startsWith('#')) {
        segments.add(HlsSegment(playlistUri.resolve(line),
            keyUri: keyUri, iv: iv, sequence: sequence));
        sequence++;
      }
    }
    return HlsMediaPlaylist(initSegment, segments);
  }

  /// The default IV: the media sequence number as a 16-byte big-endian value.
  @visibleForTesting
  static Uint8List sequenceIv(int sequence) {
    final iv = Uint8List(16);
    var value = sequence;
    for (var i = 15; i >= 0 && value > 0; i--) {
      iv[i] = value & 0xff;
      value >>= 8;
    }
    return iv;
  }

  /// AES-128-CBC with PKCS7 padding, as HLS specifies.
  @visibleForTesting
  static Uint8List decryptSegment(Uint8List data, Uint8List key, Uint8List iv) {
    final cipher = PaddedBlockCipherImpl(PKCS7Padding(), CBCBlockCipher(AESEngine()))
      ..init(
        false,
        PaddedBlockCipherParameters<CipherParameters, CipherParameters>(
          ParametersWithIV<KeyParameter>(KeyParameter(key), iv),
          null,
        ),
      );
    return cipher.process(data);
  }

  static String? _attribute(String line, String name) {
    final match = RegExp('[:,]\\s*$name=("([^"]*)"|[^,]*)').firstMatch(line);
    if (match == null) return null;
    return match.group(2) ?? match.group(1);
  }

  static Uint8List _hexToBytes(String hex) {
    final clean = hex.toLowerCase().replaceFirst('0x', '').padLeft(32, '0');
    final out = Uint8List(clean.length ~/ 2);
    for (var i = 0; i < out.length; i++) {
      out[i] = int.parse(clean.substring(i * 2, i * 2 + 2), radix: 16);
    }
    return out;
  }

  Future<String> _getText(
      Uri uri, Map<String, String> headers, CancelToken? cancelToken) async {
    final response = await _withRetry(() => _dio.getUri<String>(
          uri,
          options: Options(
              responseType: ResponseType.plain,
              headers: headers,
              receiveTimeout: _stallTimeout),
          cancelToken: cancelToken,
        ));
    return response.data ?? '';
  }

  Future<Uint8List> _getBytes(
      Uri uri, Map<String, String> headers, CancelToken? cancelToken) async {
    final response = await _withRetry(() => _dio.getUri<List<int>>(
          uri,
          options: Options(
              responseType: ResponseType.bytes,
              headers: headers,
              receiveTimeout: _stallTimeout),
          cancelToken: cancelToken,
        ));
    return Uint8List.fromList(response.data ?? const []);
  }

  /// Retries transient failures; cancellation and 4xx responses fail fast.
  static Future<T> _withRetry<T>(Future<T> Function() request) async {
    for (var attempt = 1;; attempt++) {
      try {
        return await request();
      } on DioException catch (e) {
        final status = e.response?.statusCode ?? 0;
        final permanent = CancelToken.isCancel(e) ||
            (status >= 400 && status < 500 && status != 408 && status != 429);
        if (permanent || attempt >= 5) rethrow;
        await Future<void>.delayed(Duration(seconds: 1 << (attempt - 1)));
      }
    }
  }
}
