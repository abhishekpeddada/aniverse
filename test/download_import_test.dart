import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hive/hive.dart';
// ignore: depend_on_referenced_packages
import 'package:path_provider_platform_interface/path_provider_platform_interface.dart';
import 'package:AniVerse/models/anime_model.dart';
import 'package:AniVerse/models/download_model.dart';
import 'package:AniVerse/services/anime_api_service.dart';
import 'package:AniVerse/services/download_service.dart';
import 'package:AniVerse/services/download_storage_service.dart';

class _FakeApi extends Fake implements AnimeApiService {
  @override
  Future<Map<String, dynamic>?> getAnimeInfo(String id) async => {
        'anime': Anime(id: id, title: 'Found Title'),
      };
}

class _FakePaths extends PathProviderPlatform {
  _FakePaths(this.downloads);
  final String downloads;

  @override
  Future<String?> getDownloadsPath() async => downloads;
}

/// Runs the real service against a temporary downloads folder and database.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late Directory temp;
  late String root;
  final storage = DownloadStorageService();

  setUpAll(() => Hive.registerAdapter(DownloadAdapter()));
  setUp(() async {
    temp = Directory.systemTemp.createTempSync('download_import_test');
    root = '${temp.path}/Aniverse';
    Directory(root).createSync();
    Hive.init('${temp.path}/db');
    await Hive.openBox<Download>('downloads');
    PathProviderPlatform.instance = _FakePaths(temp.path);
  });
  tearDown(() async {
    await Hive.close();
    temp.deleteSync(recursive: true);
  });

  Future<void> startApp() async {
    DownloadService(
      dio: Dio(),
      storage: storage,
      notifications: FlutterLocalNotificationsPlugin(),
      animeApi: _FakeApi(),
    );
    await Future<void>.delayed(const Duration(milliseconds: 800));
  }

  Download record(String path) => Download(
        id: 'old',
        animeId: 'abc',
        animeTitle: 'One Piece',
        episodeId: 'abc-1',
        episodeNumber: 1,
        downloadUrl: 'https://cdn.example/a.mp4',
        quality: 'sub',
        status: DownloadStatus.completed,
        filePath: path,
        createdAt: DateTime(2026),
      );

  test('an existing download is moved and its record follows it', () async {
    final old = '$root/abc_ep1_sub.mp4';
    File(old).writeAsStringSync('video');
    await storage.saveDownload(record(old));
    await startApp();
    final d = storage.getAllDownloads().single;
    expect(d.filePath, '$root/One Piece/One Piece - E001 (sub).mp4');
    expect(File(d.filePath!).existsSync(), isTrue);
  });

  test('records whose file is missing are left as they are', () async {
    await storage.saveDownload(record('$root/abc_ep1_sub.mp4'));
    await startApp();
    expect(storage.getAllDownloads().single.filePath, '$root/abc_ep1_sub.mp4');
    expect(Directory(root).listSync(), isEmpty);
  });

  test('a show folder copied back is relinked, or restored after a reinstall',
      () async {
    Directory('$root/One Piece').createSync();
    File('$root/One Piece/aniverse.json')
        .writeAsStringSync('{"animeId":"abc","title":"One Piece"}');
    for (final n in [1, 2]) {
      File('$root/One Piece/One Piece - E00$n (sub).mp4')
          .writeAsStringSync('video');
    }
    await storage.saveDownload(record('$root/abc_ep1_sub.mp4'));
    await startApp();
    final all = storage.getAllDownloads()
      ..sort((a, b) => a.episodeNumber.compareTo(b.episodeNumber));
    expect(all.map((d) => d.id == 'old'), [true, false]);
    expect(all.map((d) => d.animeTitle), ['One Piece', 'One Piece']);
    expect(all.every((d) => File(d.filePath!).existsSync()), isTrue);
    expect(all[1].episodeId, 'abc-2');
  });

  test('an old-style file without a record is titled, then moved', () async {
    File('$root/xyz_ep4_dub.mp4').writeAsStringSync('video');
    await startApp();
    final d = storage.getAllDownloads().single;
    expect(d.animeId, 'xyz');
    expect(d.filePath, '$root/Found Title/Found Title - E004 (dub).mp4');
    expect(File(d.filePath!).existsSync(), isTrue);
  });
}
