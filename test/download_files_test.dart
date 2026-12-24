import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:AniVerse/models/download_model.dart';
import 'package:AniVerse/services/download_files.dart';

Download _download({
  String animeId = 'abc123',
  String title = 'One Piece',
  int episode = 1,
  String quality = '720p',
  String? filePath,
}) =>
    Download(
      id: '$animeId-$episode',
      animeId: animeId,
      animeTitle: title,
      animeImage: 'https://img.example/a.jpg',
      episodeId: '$animeId-$episode',
      episodeNumber: episode,
      downloadUrl: 'https://cdn.example/a.mp4',
      quality: quality,
      status: DownloadStatus.completed,
      filePath: filePath,
      createdAt: DateTime(2026),
    );

void main() {
  late Directory temp;
  late String root;

  setUp(() {
    temp = Directory.systemTemp.createTempSync('download_files_test');
    root = '${temp.path}/Aniverse';
    Directory(root).createSync();
  });
  tearDown(() => temp.deleteSync(recursive: true));

  test('names are readable, sorted and valid on every platform', () {
    expect(DownloadFiles.episodeFileName(_download(episode: 2)),
        'One Piece - E002 (720p).mp4');
    String safe(String s) => DownloadFiles.safeName(s, fallback: 'id1');
    expect(safe('Re:Zero / "What?"'), 'Re Zero What');
    expect(safe('.hack//Sign...'), 'hack Sign');
    expect(safe('???'), 'id1');
    expect(safe('CON'), '_CON');
    expect(safe('../../etc'), 'etc');
    expect(utf8.encode(safe('進撃の巨人' * 50)).length, lessThanOrEqualTo(180));
    expect(safe('a' * 79 + '😀😀'), 'a' * 79 + '😀');
  });

  test('a saved episode is found again with its id, title and quality', () {
    final path = DownloadFiles.episodePath(root, _download(episode: 1071));
    File(path).writeAsStringSync('video');
    expect(path, '$root/One Piece/One Piece - E1071 (720p).mp4');

    final found = DownloadFiles.scan(root).single;
    expect(found.file.path, path);
    expect(found.animeId, 'abc123');
    expect(found.episodeNumber, 1071);
    expect(found.quality, '720p');
    expect(found.animeTitle, 'One Piece');
    expect(found.animeImage, 'https://img.example/a.jpg');
  });

  test('old-style files are still found', () {
    File('$root/a_ep_x_ep12_sub.mp4').writeAsStringSync('video');
    final found = DownloadFiles.scan(root).single;
    expect(found.animeId, 'a_ep_x');
    expect(found.episodeNumber, 12);
    expect(found.quality, 'sub');
    expect(found.animeTitle, isNull);
  });

  test('scan ignores folders without a usable id file, and other files', () {
    Directory('$root/A').createSync();
    File('$root/A/A - E001 (sub).mp4').writeAsStringSync('');
    Directory('$root/B').createSync();
    File('$root/B/aniverse.json').writeAsStringSync('{broken');
    File('$root/B/B - E001 (sub).mp4').writeAsStringSync('');
    final path = DownloadFiles.episodePath(root, _download());
    File('$path.part').writeAsStringSync('');
    File(DownloadFiles.subtitlePathFor(path)).writeAsStringSync('');
    expect(DownloadFiles.scan(root), isEmpty);
  });

  test('different shows with the same title get separate folders', () {
    final a = DownloadFiles.episodePath(root, _download());
    final b = DownloadFiles.episodePath(root, _download(animeId: 'other'));
    expect(File(a).parent.path, '$root/One Piece');
    expect(File(b).parent.path, '$root/One Piece (2)');
    // Both keep their folder, even if the title later changes.
    expect(
        File(DownloadFiles.episodePath(
                root, _download(animeId: 'other', title: 'New', episode: 2)))
            .parent
            .path,
        '$root/One Piece (2)');
  });

  test('a deleted id file is rewritten only for the show that owns the folder',
      () {
    final path = DownloadFiles.episodePath(root, _download());
    File(path).writeAsStringSync('video');
    File('$root/One Piece/aniverse.json').deleteSync();

    final other = DownloadFiles.episodePath(root, _download(animeId: 'other'));
    expect(File(other).parent.path, '$root/One Piece (2)');
    final own = DownloadFiles.episodePath(root, _download(episode: 2),
        knownPaths: [path]);
    expect(File(own).parent.path, '$root/One Piece');
    expect(DownloadFiles.scan(root).single.animeId, 'abc123');
  });

  test('moveLegacy moves the video with its subtitle and skip times', () {
    final old = '$root/abc123_ep3_720p.mp4';
    File(old).writeAsStringSync('video');
    File('$root/abc123_ep3_720p.vtt').writeAsStringSync('subs');
    File('$root/abc123_ep3_720p.skip.json').writeAsStringSync('{}');

    final to =
        DownloadFiles.moveLegacy(root, _download(episode: 3, filePath: old));
    expect(to, '$root/One Piece/One Piece - E003 (720p).mp4');
    expect(File(to!).readAsStringSync(), 'video');
    expect(File('$root/One Piece/One Piece - E003 (720p).vtt').existsSync(),
        isTrue);
    expect(
        File('$root/One Piece/One Piece - E003 (720p).skip.json').existsSync(),
        isTrue);
    expect(Directory(root).listSync().whereType<File>(), isEmpty);
  });

  test('moveLegacy leaves missing, foreign and conflicting files alone', () {
    final old = '$root/abc123_ep1_720p.mp4';
    final d = _download(filePath: old);
    expect(DownloadFiles.moveLegacy(root, d), isNull);
    expect(Directory(root).listSync(), isEmpty);

    final elsewhere = '${temp.path}/abc123_ep1_720p.mp4';
    File(elsewhere).writeAsStringSync('video');
    expect(DownloadFiles.moveLegacy(root, _download(filePath: elsewhere)),
        isNull);

    File(old).writeAsStringSync('old');
    File(DownloadFiles.episodePath(root, d)).writeAsStringSync('new');
    expect(DownloadFiles.moveLegacy(root, d), isNull);
    expect(File(old).readAsStringSync(), 'old');
  });

  test('moveLegacy puts the sidecars back if the video cannot be moved', () {
    final old = '$root/abc123_ep1_720p.mp4';
    final d = _download(filePath: old);
    File(old).writeAsStringSync('video');
    File('$root/abc123_ep1_720p.vtt').writeAsStringSync('subs');
    // A directory in the way makes the video's rename fail.
    Directory(DownloadFiles.episodePath(root, d)).createSync();

    expect(DownloadFiles.moveLegacy(root, d), isNull);
    expect(File(old).existsSync(), isTrue);
    expect(File('$root/abc123_ep1_720p.vtt').existsSync(), isTrue);
  });

  test('removeFolderIfEmpty only removes a folder with just the id file', () {
    final path = DownloadFiles.episodePath(root, _download());
    final extra = File('$root/One Piece/notes.txt')..writeAsStringSync('mine');
    DownloadFiles.removeFolderIfEmpty(root, path);
    expect(extra.existsSync(), isTrue);
    extra.deleteSync();
    DownloadFiles.removeFolderIfEmpty(root, path);
    expect(Directory('$root/One Piece').existsSync(), isFalse);
    DownloadFiles.removeFolderIfEmpty(root, '$root/x_ep1_sub.mp4');
    expect(Directory(root).existsSync(), isTrue);
  });
}
