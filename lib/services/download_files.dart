import 'dart:convert';
import 'dart:io';

import '../models/download_model.dart';
import 'aniskip_service.dart';

/// An episode file found in the downloads folder.
class FoundEpisode {
  final File file;
  final String animeId;
  final int episodeNumber;
  final String quality;

  /// From the show's [DownloadFiles.metaFileName]; null for old-style files.
  final String? animeTitle;
  final String? animeImage;

  FoundEpisode({
    required this.file,
    required this.animeId,
    required this.episodeNumber,
    required this.quality,
    this.animeTitle,
    this.animeImage,
  });
}

/// Names and finds downloaded files. Each show has its own folder, readable
/// outside the app, with its anime id in a small file next to the episodes:
///
///     Aniverse/One Piece/One Piece - E001 (720p).mp4
///     Aniverse/One Piece/aniverse.json
///
/// Versions up to 1.4.3 saved `{animeId}_ep{number}_{quality}.mp4` directly in
/// the downloads folder. Those files are still recognised.
///
/// File access here is synchronous so that parallel downloads of a new show
/// can't interleave while its folder is being set up.
class DownloadFiles {
  static const metaFileName = 'aniverse.json';

  static final _episodeName = RegExp(r' - E(\d+) \((.+)\)\.mp4$');
  static final _legacyName = RegExp(r'^(.+)_ep(\d+)_(.+)\.mp4$');
  static final _unsafe = RegExp(r'[<>:"/\\|?*\x00-\x1f\x7f]');
  static final _windowsReserved =
      RegExp(r'^(con|prn|aux|nul|com\d|lpt\d)(\.|$)', caseSensitive: false);

  static String _join(String a, String b) => '$a${Platform.pathSeparator}$b';

  static String _basename(FileSystemEntity e) =>
      e.path.split(Platform.pathSeparator).last;

  /// [title] as a file name that's valid on Android, Linux and Windows, and
  /// short enough to be used for both the folder and the file.
  static String safeName(String title, {required String fallback}) {
    String clean(String s) {
      final spaced =
          s.replaceAll(_unsafe, ' ').replaceAll(RegExp(r'\s+'), ' ');
      final kept = StringBuffer();
      var chars = 0, bytes = 0;
      for (final rune in spaced.trim().runes) {
        final char = String.fromCharCode(rune);
        bytes += utf8.encode(char).length;
        if (++chars > 80 || bytes > 180) break;
        kept.write(char);
      }
      // Leading dots hide the folder; Windows drops trailing dots and spaces.
      return kept.toString().replaceAll(RegExp(r'^[. ]+|[. ]+$'), '');
    }

    var name = clean(title);
    if (name.isEmpty) name = clean(fallback);
    if (name.isEmpty) name = 'Anime';
    return _windowsReserved.hasMatch(name) ? '_$name' : name;
  }

  static String episodeFileName(Download d) {
    final title = safeName(d.animeTitle, fallback: d.animeId);
    final number = d.episodeNumber.toString().padLeft(3, '0');
    return '$title - E$number (${safeName(d.quality, fallback: 'video')}).mp4';
  }

  static String legacyPath(String root, Download d) =>
      _join(root, '${d.animeId}_ep${d.episodeNumber}_${d.quality}.mp4');

  /// Where [d] should be saved under [root]. Creates the show's folder.
  ///
  /// [knownPaths] are files the app already has for this show, so its folder
  /// is still found if the user deleted the id file.
  static String episodePath(String root, Download d,
      {Iterable<String> knownPaths = const []}) {
    final folder = _showFolder(root, d, knownPaths);
    return _join(folder.path, episodeFileName(d));
  }

  static Directory _showFolder(
      String root, Download d, Iterable<String> knownPaths) {
    final rootDir = Directory(root)..createSync(recursive: true);

    for (final dir in rootDir.listSync().whereType<Directory>()) {
      if (_readMeta(dir)?.animeId == d.animeId) return dir;
    }

    for (final path in knownPaths) {
      final dir = File(path).parent;
      if (dir.parent.path == rootDir.path &&
          dir.existsSync() &&
          _readMeta(dir) == null) {
        _writeMeta(dir, d);
        return dir;
      }
    }

    // A folder with files but no id may belong to another show: leave it alone.
    final base = safeName(d.animeTitle, fallback: d.animeId);
    for (var n = 1;; n++) {
      final dir = Directory(_join(root, n == 1 ? base : '$base ($n)'));
      if (FileSystemEntity.typeSync(dir.path) ==
          FileSystemEntityType.notFound) {
        dir.createSync();
      } else if (!dir.existsSync() || dir.listSync().isNotEmpty) {
        continue;
      }
      _writeMeta(dir, d);
      return dir;
    }
  }

  static void _writeMeta(Directory dir, Download d) {
    File(_join(dir.path, metaFileName)).writeAsStringSync(
      const JsonEncoder.withIndent('  ').convert({
        'animeId': d.animeId,
        'title': d.animeTitle,
        if (d.animeImage != null) 'image': d.animeImage,
      }),
      flush: true,
    );
  }

  static ({String animeId, String? title, String? image})? _readMeta(
      Directory dir) {
    try {
      final json =
          jsonDecode(File(_join(dir.path, metaFileName)).readAsStringSync());
      if (json is! Map) return null;
      final id = json['animeId'], title = json['title'], image = json['image'];
      if (id is! String || id.isEmpty) return null;
      return (
        animeId: id,
        title: title is String && title.isNotEmpty ? title : null,
        image: image is String ? image : null,
      );
    } catch (_) {
      return null; // Missing or damaged.
    }
  }

  /// Episodes in [root]: old-style files, and those in show folders.
  static List<FoundEpisode> scan(String root) {
    final found = <FoundEpisode>[];
    for (final entry in Directory(root).listSync()) {
      if (entry is File) {
        final match = _legacyName.firstMatch(_basename(entry));
        if (match == null) continue;
        found.add(FoundEpisode(
          file: entry,
          animeId: match.group(1)!,
          episodeNumber: int.tryParse(match.group(2)!) ?? 1,
          quality: match.group(3)!,
        ));
      } else if (entry is Directory) {
        final meta = _readMeta(entry);
        if (meta == null) continue;
        for (final file in entry.listSync().whereType<File>()) {
          final match = _episodeName.firstMatch(_basename(file));
          final number = int.tryParse(match?.group(1) ?? '');
          if (match == null || number == null) continue;
          found.add(FoundEpisode(
            file: file,
            animeId: meta.animeId,
            episodeNumber: number,
            quality: match.group(2)!,
            animeTitle: meta.title,
            animeImage: meta.image,
          ));
        }
      }
    }
    return found;
  }

  /// Moves [d]'s old-style file and its sidecars into the show's folder.
  /// Returns the new path, or null if there was nothing to move or the move
  /// failed, in which case the files are left where they were.
  static String? moveLegacy(String root, Download d,
      {Iterable<String> knownPaths = const []}) {
    final from = d.filePath;
    if (from == null || from != legacyPath(root, d)) return null;
    if (!File(from).existsSync()) return null;

    final moved = <(String, String)>[];
    try {
      final to = episodePath(root, d, knownPaths: knownPaths);
      if (File(to).existsSync()) return null;
      // The video goes last: until then the old path still plays.
      for (final (src, dst) in [
        (subtitlePathFor(from), subtitlePathFor(to)),
        (
          AniSkipService.sidecarPathFor(from),
          AniSkipService.sidecarPathFor(to)
        ),
        (from, to),
      ]) {
        if (!File(src).existsSync()) continue;
        File(src).renameSync(dst);
        moved.add((src, dst));
      }
      return to;
    } on FileSystemException {
      for (final (src, dst) in moved.reversed) {
        try {
          File(dst).renameSync(src);
        } on FileSystemException {
          // Sidecars are optional; the video itself hasn't moved.
        }
      }
      return null;
    }
  }

  /// Removes the folder [videoPath] was in if only the id file is left.
  static void removeFolderIfEmpty(String root, String videoPath) {
    final dir = File(videoPath).parent;
    if (dir.parent.path != root || !dir.existsSync()) return;
    final left = dir.listSync();
    if (left.length != 1 || _basename(left.single) != metaFileName) return;
    try {
      left.single.deleteSync();
      dir.deleteSync();
    } on FileSystemException {
      // Harmless leftovers.
    }
  }

  /// Where the subtitle for the video at [videoPath] is stored.
  static String subtitlePathFor(String videoPath) =>
      '${videoPath.replaceFirst(RegExp(r'\.[^./]+$'), '')}.vtt';
}
