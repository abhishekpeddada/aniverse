import 'dart:typed_data';

/// Puts the audio of one MPEG-TS segment into a video-only one.
///
/// Some streams keep the audio in its own playlist. Both are copied as they
/// are: the audio packets get a free packet id, are announced in the video's
/// program map, and are placed by timestamp between the video packets.
class TsAudioMerger {
  static const _packet = 188;

  /// Stream types of MP3, AAC (ADTS and LATM) and AC-3.
  static const _audioTypes = {0x03, 0x04, 0x0f, 0x11, 0x81};

  /// Returns [video] itself if it already has audio. Throws a
  /// [FormatException] if either isn't MPEG-TS.
  static Uint8List merge(Uint8List video, Uint8List audio) {
    try {
      return _merge(video, audio);
    } on RangeError {
      throw const FormatException('Damaged MPEG-TS segment');
    }
  }

  static Uint8List _merge(Uint8List video, Uint8List audio) {
    final program = _program(video);
    if (program.streams.any((s) => _audioTypes.contains(s[0]))) return video;
    final source = _program(audio).streams.firstWhere(
        (s) => _audioTypes.contains(s[0]),
        orElse: () => throw const FormatException('Segment has no audio'));

    final videoPids = {for (final s in program.streams) _streamPid(s)};
    var newPid = 0x101;
    while (newPid == program.mapPid || videoPids.contains(newPid)) {
      newPid++;
    }
    final entry = [
      source[0],
      0xe0 | newPid >> 8,
      newPid & 0xff,
      ...source.skip(3),
    ];

    // Audio packets, grouped by the timestamped frame they belong to.
    final sourcePid = _streamPid(source);
    final groups = <({int? time, BytesBuilder data})>[];
    for (var o = 0; o < audio.length; o += _packet) {
      if (_pid(audio, o) != sourcePid) continue;
      final packet = Uint8List.fromList(
          Uint8List.sublistView(audio, o, o + _packet));
      packet[1] = (packet[1] & 0xe0) | newPid >> 8;
      packet[2] = newPid & 0xff;
      if (_startsUnit(audio, o) || groups.isEmpty) {
        groups.add((time: _time(audio, o), data: BytesBuilder()));
      }
      groups.last.data.add(packet);
    }

    final out = BytesBuilder();
    var next = 0;
    for (var o = 0; o < video.length; o += _packet) {
      final packet = Uint8List.sublistView(video, o, o + _packet);
      final pid = _pid(video, o);
      if (pid == program.mapPid && _startsUnit(video, o)) {
        out.add(_withStream(packet, entry));
        continue;
      }
      final time = videoPids.contains(pid) && _startsUnit(video, o)
          ? _time(video, o)
          : null;
      if (time != null) {
        while (next < groups.length && _isDue(groups[next].time, time)) {
          out.add(groups[next++].data.takeBytes());
        }
      }
      out.add(packet);
    }
    for (final group in groups.skip(next)) {
      out.add(group.data.takeBytes());
    }
    return out.takeBytes();
  }

  /// Whether [audio] is at or before [video]; the 33-bit clock wraps around.
  static bool _isDue(int? audio, int video) =>
      audio == null || ((video - audio) & 0x1ffffffff) < 0x100000000;

  static int _pid(Uint8List b, int o) => (b[o + 1] & 0x1f) << 8 | b[o + 2];

  static int _streamPid(Uint8List entry) =>
      (entry[1] & 0x1f) << 8 | entry[2];

  static bool _startsUnit(Uint8List b, int o) => b[o + 1] & 0x40 != 0;

  static int _payload(Uint8List b, int o) {
    final control = b[o + 3] >> 4 & 3;
    if (control & 1 == 0) return o + _packet;
    return o + 4 + (control & 2 != 0 ? 1 + b[o + 4] : 0);
  }

  /// Where the table in the packet at [o] starts, after its pointer field.
  static int _section(Uint8List b, int o) {
    final payload = _payload(b, o);
    return payload + 1 + b[payload];
  }

  static int _length12(Uint8List b, int i) => (b[i] & 0x0f) << 8 | b[i + 1];

  /// The program map's packet id and its stream entries.
  static ({int mapPid, List<Uint8List> streams}) _program(Uint8List b) {
    if (b.isEmpty || b.length % _packet != 0) {
      throw const FormatException('Not an MPEG-TS segment');
    }
    int? mapPid;
    for (var o = 0; o < b.length; o += _packet) {
      if (b[o] != 0x47) throw const FormatException('Not an MPEG-TS segment');
      if (!_startsUnit(b, o)) continue;
      final pid = _pid(b, o);
      if (pid == 0) {
        final s = _section(b, o);
        final end = s + 3 + _length12(b, s + 1) - 4;
        for (var i = s + 8; i < end; i += 4) {
          // Program 0 points to the network table instead.
          if (b[i] << 8 | b[i + 1] != 0) {
            mapPid = (b[i + 2] & 0x1f) << 8 | b[i + 3];
            break;
          }
        }
      } else if (pid == mapPid) {
        final s = _section(b, o);
        final end = s + 3 + _length12(b, s + 1) - 4;
        final streams = <Uint8List>[];
        for (var i = s + 12 + _length12(b, s + 10); i < end;) {
          final length = 5 + _length12(b, i + 3);
          streams.add(Uint8List.sublistView(b, i, i + length));
          i += length;
        }
        return (mapPid: mapPid!, streams: streams);
      }
    }
    throw const FormatException('MPEG-TS segment has no program map');
  }

  /// The program map [packet] with one more stream [entry].
  static Uint8List _withStream(Uint8List packet, List<int> entry) {
    final s = _section(packet, 0);
    final end = s + 3 + _length12(packet, s + 1) - 4;
    final section = [...packet.getRange(s, end), ...entry];
    final length = section.length - 3 + 4;
    section[1] = (section[1] & 0xf0) | length >> 8;
    section[2] = length & 0xff;
    final crc = _crc32(section);
    section.addAll([crc >> 24, crc >> 16 & 0xff, crc >> 8 & 0xff, crc & 0xff]);
    if (s + section.length > _packet) {
      throw const FormatException('No room for audio in the program map');
    }
    return Uint8List(_packet)
      ..fillRange(0, _packet, 0xff)
      ..setRange(0, s, packet)
      ..setRange(s, s + section.length, section);
  }

  static int _crc32(List<int> data) {
    var crc = 0xffffffff;
    for (final byte in data) {
      crc ^= byte << 24;
      for (var i = 0; i < 8; i++) {
        crc = (crc & 0x80000000 != 0 ? crc << 1 ^ 0x04c11db7 : crc << 1) &
            0xffffffff;
      }
    }
    return crc;
  }

  /// The decode time of the frame that starts in the packet at [o].
  static int? _time(Uint8List b, int o) {
    final p = _payload(b, o);
    if (p + 19 > o + _packet) return null;
    if (b[p] != 0 || b[p + 1] != 0 || b[p + 2] != 1) return null;
    final flags = b[p + 7];
    if (flags & 0x80 == 0) return null;
    final t = flags & 0x40 != 0 ? p + 14 : p + 9;
    return (b[t] >> 1 & 7) << 30 |
        b[t + 1] << 22 |
        (b[t + 2] >> 1) << 15 |
        b[t + 3] << 7 |
        b[t + 4] >> 1;
  }
}
