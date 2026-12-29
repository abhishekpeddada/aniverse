import 'dart:io';
import 'dart:async';
import 'package:dio/dio.dart';
import 'package:path_provider/path_provider.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter/foundation.dart' show debugPrint;
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:permission_handler/permission_handler.dart';
import '../models/download_model.dart';
import '../models/anime_model.dart';
import 'download_files.dart';
import 'download_storage_service.dart';
import 'anime_api_service.dart';
import 'hls_downloader.dart';
import 'aniskip_service.dart';
import 'stream_settings.dart';

class DownloadService {
  final Dio _dio;
  final DownloadStorageService _storage;
  final FlutterLocalNotificationsPlugin _notifications;
  final AnimeApiService _animeApi;
  final Map<String, CancelToken> _cancelTokens = {};
  final Map<String, StreamController<double>> _progressControllers = {};
  final Set<String> _processingIds = {};
  final Set<String> _processingEpisodes = {}; // Track episodes being processed to prevent duplicates
  bool _isForegroundServiceRunning = false;
  late final HlsDownloader _hls = HlsDownloader(_dio);

  /// Headers for sources that don't specify their own (AllAnime-era links).
  static const _defaultHeaders = {
    'Referer': 'https://mkissa.to',
    'User-Agent':
        'Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0',
    'Origin': 'https://mkissa.to',
  };

  DownloadService({
    required Dio dio,
    required DownloadStorageService storage,
    required FlutterLocalNotificationsPlugin notifications,
    required AnimeApiService animeApi,
  })  : _dio = dio,
        _storage = storage,
        _notifications = notifications,
        _animeApi = animeApi {
    _initForegroundTask();
    _recoverActiveDownloads();
    importOrphanedDownloads();
  }

  Future<void> _recoverActiveDownloads() async {
    // Give storage time to initialize if needed
    await Future.delayed(const Duration(milliseconds: 500));
    final activeDownloads = _storage.getActiveDownloads();
    
    for (final download in activeDownloads) {
      if (download.status == DownloadStatus.downloading) {
        if (!_processingIds.contains(download.id)) {
          await _storage.updateDownload(download.copyWith(status: DownloadStatus.paused));
        }
      }
    }
  }

  Future<void> importOrphanedDownloads() async {
    try {
      // Check permissions first without requesting
      bool hasPermission = false;
      if (Platform.isAndroid) {
         if ((await Permission.manageExternalStorage.status).isGranted || 
             (await Permission.storage.status).isGranted) {
           hasPermission = true;
         }
      } else {
        hasPermission = true;
      }
      
      if (!hasPermission) return;

      final path = await _getDownloadPath();
      final dir = Directory(path);
      if (!await dir.exists()) return;

      final restoredDownloads = <Download>[];

      for (final found in DownloadFiles.scan(path)) {
        final file = found.file;
        final animeId = found.animeId;
        final epNum = found.episodeNumber;
        final existingDownloads = _storage.getAllDownloads();

        // Skip if path already exists in DB
        if (existingDownloads.any((d) => d.filePath == file.path)) continue;

        final filename = file.path.substring(path.length + 1);

        // Skip if this episode is currently being downloaded (to avoid creating duplicates)
        if (_processingEpisodes.contains('${animeId}_ep$epNum')) {
          debugPrint('Skipping import of $filename - episode is currently being downloaded');
          continue;
        }

        // Also check if there's already a download for this anime+episode (any status)
        final sameEpisode = existingDownloads
            .where((d) => d.animeId == animeId && d.episodeNumber == epNum)
            .toList();
        if (sameEpisode.isNotEmpty) {
          // If its file is gone, e.g. moved away and copied back into a show
          // folder, point the record at this one.
          final playable = sameEpisode.any(
              (d) => d.filePath != null && File(d.filePath!).existsSync());
          final completed = sameEpisode
              .where((d) => d.status == DownloadStatus.completed)
              .toList();
          if (!playable && completed.isNotEmpty) {
            final size = await file.length();
            await _storage.updateDownload(completed.first.copyWith(
              filePath: file.path,
              quality: found.quality,
              totalBytes: size,
              downloadedBytes: size,
            ));
            debugPrint('Relinked $filename to its existing download');
          } else {
            debugPrint('Skipping import of $filename - download record already exists for episode');
          }
          continue;
        }

        // We can't recover the exact Episode ID from the file, so we generate a consistent one
        // But we DO have the real Anime ID and Episode Number, which allows us to match in UI.
        final download = Download(
          id: 'restored_${filename.hashCode}',
          animeId: animeId, // Use REAL Anime ID
          // Old-style files don't have the title, use ID
          animeTitle: found.animeTitle ?? 'Restored ($animeId)',
          animeImage: found.animeImage,
          // The app's own episode id shape, so the restored file
          // matches its episode in the anime's episode list.
          episodeId: animeId.startsWith('raiden_') ? animeId : '$animeId-$epNum',
          episodeNumber: epNum,
          downloadUrl: 'file://${file.path}',
          quality: found.quality,
          status: DownloadStatus.completed,
          filePath: file.path,
          totalBytes: await file.length(),
          downloadedBytes: await file.length(),
          createdAt: await file.lastModified(),
          completedAt: await file.lastModified(),
        );

        await _storage.saveDownload(download);
        restoredDownloads.add(download);
        debugPrint('Restored orphaned download: $filename (Anime: $animeId, Ep: $epNum)');
      }

      await _organizeLegacyDownloads(path);

      // Also check if we have any existing restored downloads that need metadata
      final existingRestored = _storage.getAllDownloads().where((d) => 
          d.id.startsWith('restored_') && 
          d.animeTitle.startsWith('Restored (')
      );
      // Files in a show folder already have their title.
      final untitled = {
        for (final d in restoredDownloads)
          if (d.animeTitle.startsWith('Restored (')) d.id: d,
        for (final d in existingRestored) d.id: d,
      }.values.toList();

      // Fetch metadata for restored downloads in background, then file them
      // under the title that was found.
      if (untitled.isNotEmpty) {
        unawaited(_fetchMetadataForRestored(untitled)
            .then((_) => _organizeLegacyDownloads(path)));
      }
    } catch (e) {
      debugPrint('Failed to import orphaned downloads: $e');
    }
  }

  /// Moves completed downloads saved by versions up to 1.4.3 into a folder per
  /// show. Files that can't be moved stay where they are and keep playing.
  Future<void> _organizeLegacyDownloads(String root) async {
    for (final d in _storage.getCompletedDownloads()) {
      if (d.animeTitle.startsWith('Restored (')) continue; // No title yet
      if (_processingEpisodes.contains('${d.animeId}_ep${d.episodeNumber}')) {
        continue;
      }
      try {
        final moved = DownloadFiles.moveLegacy(root, d,
            knownPaths: _knownPaths(d.animeId));
        if (moved != null) {
          await _storage.updateDownload(d.copyWith(filePath: moved));
        }
      } catch (e) {
        debugPrint('Could not move ${d.filePath}: $e');
      }
    }
  }

  List<String> _knownPaths(String animeId) => [
        for (final d in _storage.getAllDownloads())
          if (d.animeId == animeId && d.filePath != null) d.filePath!,
      ];

  /// Where to save [download]. A partial file from an older version is
  /// continued in place, and moved to the show's folder once complete.
  Future<String> _filePathFor(Download download) async {
    final root = await _getDownloadPath();
    final legacy = DownloadFiles.legacyPath(root, download);
    if (await File(legacy).exists()) return legacy;
    try {
      return DownloadFiles.episodePath(root, download,
          knownPaths: _knownPaths(download.animeId));
    } on FileSystemException catch (e) {
      debugPrint('Could not set up the show folder: $e');
      return legacy;
    }
  }

  Future<void> _fetchMetadataForRestored(List<Download> orphans) async {
    debugPrint('Fetching metadata for ${orphans.length} orphans...');
    final animeIds = orphans.map((d) => d.animeId).toSet();
    
    for (final animeId in animeIds) {
      if (animeId.startsWith('imported_') || animeId.startsWith('restored_')) continue; 
      
      try {
        final info = await _animeApi.getAnimeInfo(animeId);
        if (info != null && info['anime'] is Anime) {
           final Anime anime = info['anime'];
           // Find all downloads for this anime that need updating
           final relevant = orphans.where((d) => d.animeId == animeId);
           
           for (final download in relevant) {
             // Re-read it: it may have changed or been deleted meanwhile.
             final current = _storage.getDownload(download.id);
             if (current == null) continue;
             final updated = current.copyWith(
               animeTitle: anime.title,
               animeImage: anime.image,
             );
             await _storage.updateDownload(updated);
           }
           debugPrint('Updated metadata for ${anime.title}');
        }
      } catch (e) {
        debugPrint('Failed to fetch metadata for $animeId: $e');
      }
    }
  }

  Future<void> initNotifications() async {
    const androidSettings =
        AndroidInitializationSettings('@mipmap/ic_launcher');
    const initSettings = InitializationSettings(android: androidSettings);
    await _notifications.initialize(initSettings);

    const androidChannel = AndroidNotificationChannel(
      'downloads',
      'Downloads',
      description: 'Episode download progress',
      importance: Importance.low,
    );

    await _notifications
        .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin>()
        ?.createNotificationChannel(androidChannel);
  }

  void _initForegroundTask() {
    FlutterForegroundTask.init(
      androidNotificationOptions: AndroidNotificationOptions(
        channelId: 'download_foreground',
        channelName: 'Download Service',
        channelDescription: 'Keeps downloads running in background',
        channelImportance: NotificationChannelImportance.LOW,
        priority: NotificationPriority.LOW,
      ),
      iosNotificationOptions: const IOSNotificationOptions(),
      foregroundTaskOptions: ForegroundTaskOptions(
        eventAction: ForegroundTaskEventAction.nothing(),
        autoRunOnBoot: false,
        autoRunOnMyPackageReplaced: false,
        allowWakeLock: true,
        allowWifiLock: true,
      ),
    );
  }

  Future<void> _startForegroundService() async {
    if (_isForegroundServiceRunning) return;

    try {
      final hasPermission =
          await FlutterForegroundTask.checkNotificationPermission();
      if (hasPermission != NotificationPermission.granted) {
        await FlutterForegroundTask.requestNotificationPermission();
      }

      await FlutterForegroundTask.startService(
        serviceId: 256,
        notificationTitle: 'Downloading episodes',
        notificationText: 'Downloads in progress',
        callback: null,
      );

      _isForegroundServiceRunning = true;
    } catch (e) {
      debugPrint('Foreground service not available (desktop): $e');
    }
  }

  Future<void> _stopForegroundService() async {
    if (!_isForegroundServiceRunning) return;

    final activeDownloads = _storage.getActiveDownloads();
    if (activeDownloads.isEmpty) {
      await FlutterForegroundTask.stopService();
      _isForegroundServiceRunning = false;
    }
  }

  Future<String> _getDownloadPath() async {
    Directory? directory;
    
    if (Platform.isAndroid) {
      // Use standard Download directory
      directory = Directory('/storage/emulated/0/Download');
    } else if (Platform.isWindows || Platform.isLinux || Platform.isMacOS) {
      // The user's Downloads folder (XDG on Linux, Known Folder on Windows),
      // so episodes are easy to find and survive reinstalls.
      directory = await getDownloadsDirectory() ??
          await getApplicationDocumentsDirectory();
    } else {
      directory = await getApplicationDocumentsDirectory();
    }
    
    final downloadsDir =
        Directory('${directory.path}${Platform.pathSeparator}Aniverse');
    if (!await downloadsDir.exists()) {
      await downloadsDir.create(recursive: true);
    }
    return downloadsDir.path;
  }

  Future<bool> _requestStoragePermission() async {
    if (!Platform.isAndroid) return true;

    // Try manageExternalStorage first (Android 11+)
    var status = await Permission.manageExternalStorage.status;
    if (status.isGranted) return true;

    // Request manageExternalStorage
    if (status.isDenied) {
      status = await Permission.manageExternalStorage.request();
      if (status.isGranted) return true;
    }

    // Fallback: try regular storage permission (Android 10 and below)
    var storageStatus = await Permission.storage.status;
    if (storageStatus.isGranted) return true;
    
    if (storageStatus.isDenied) {
      storageStatus = await Permission.storage.request();
      if (storageStatus.isGranted) return true;
    }

    // If permanently denied, open app settings
    if (status.isPermanentlyDenied || storageStatus.isPermanentlyDenied) {
      await openAppSettings();
    }

    return false;
  }

  Stream<double> getProgressStream(String downloadId) {
    if (!_progressControllers.containsKey(downloadId)) {
      _progressControllers[downloadId] = StreamController<double>.broadcast();
    }
    return _progressControllers[downloadId]!.stream;
  }

  Future<Download> startDownload({
    required String animeId,
    required String animeTitle,
    String? animeImage,
    required String episodeId,
    required int episodeNumber,
    String? episodeTitle,
    required String downloadUrl,
    required String quality,
    Map<String, String>? headers,
    String? subtitleUrl,
    String? malId,
  }) async {
    final downloadId = '${episodeId}_$quality';
    final episodeKey = '${animeId}_ep$episodeNumber'; // Unique key for episode regardless of episodeId

    // Check storage permission first
    final hasPermission = await _requestStoragePermission();
    if (!hasPermission) {
      throw Exception('Storage permission denied. Please grant storage access to download episodes.');
    }
    
    // Note: importOrphanedDownloads is called in constructor, not here
    // Calling it during active downloads can cause race conditions

    // Check if this exact download ID is being processed
    if (_processingIds.contains(downloadId)) {
      return _storage.getDownload(downloadId) ?? 
          Download(
            id: downloadId,
            animeId: animeId,
            animeTitle: animeTitle,
            episodeId: episodeId,
            episodeNumber: episodeNumber,
            downloadUrl: downloadUrl,
            quality: quality,
            status: DownloadStatus.downloading,
            createdAt: DateTime.now(),
          ); // Return dummy or existing if locked
    }
    
    // Check if this episode (by animeId + episodeNumber) is already being processed
    // This prevents race conditions when downloading the same episode with different parameters
    if (_processingEpisodes.contains(episodeKey)) {
      debugPrint('Episode $episodeKey is already being processed, skipping duplicate download');
      // Return existing download if any, or a placeholder
      final allDownloads = _storage.getAllDownloads();
      final existingForEpisode = allDownloads.where((d) => 
          d.animeId == animeId && d.episodeNumber == episodeNumber
      ).toList();
      if (existingForEpisode.isNotEmpty) {
        return existingForEpisode.first;
      }
      // Return a placeholder download
      return Download(
        id: downloadId,
        animeId: animeId,
        animeTitle: animeTitle,
        episodeId: episodeId,
        episodeNumber: episodeNumber,
        downloadUrl: downloadUrl,
        quality: quality,
        status: DownloadStatus.downloading,
        createdAt: DateTime.now(),
      );
    }
            
    _processingIds.add(downloadId);
    _processingEpisodes.add(episodeKey);

    try {
      // Check if download with this exact ID already exists and is completed
      final existingDownload = _storage.getDownload(downloadId);
      if (existingDownload != null &&
          existingDownload.status == DownloadStatus.completed) {
        return existingDownload;
      }

      // Delete any existing COMPLETED downloads for the same episode (by animeId + episodeNumber)
      // This prevents duplicate entries in the completed downloads list
      // Uses animeId + episodeNumber which is more reliable than episodeId alone
      // IMPORTANT: Only delete COMPLETED downloads - don't touch downloading/paused/failed ones
      final allDownloads = _storage.getAllDownloads();
      final existingCompletedDownloads = allDownloads.where((d) => 
          d.animeId == animeId && 
          d.episodeNumber == episodeNumber &&
          d.id != downloadId &&
          d.status == DownloadStatus.completed // Only delete completed ones!
      ).toList();
      
      for (final oldDownload in existingCompletedDownloads) {
        debugPrint('Removing old completed download ${oldDownload.id} for episode $episodeKey');
        await deleteDownload(oldDownload.id);
      }

      final download = Download(
        id: downloadId,
        animeId: animeId,
        animeTitle: animeTitle,
        animeImage: animeImage,
        episodeId: episodeId,
        episodeNumber: episodeNumber,
        episodeTitle: episodeTitle,
        downloadUrl: downloadUrl,
        quality: quality,
        status: DownloadStatus.downloading,
        createdAt: DateTime.now(),
      );

      await _storage.saveDownload(download);

      await _startForegroundService();

      final filePath = await _filePathFor(download);

      final cancelToken = CancelToken();
      _cancelTokens[downloadId] = cancelToken;

      DateTime lastUpdate = DateTime.now();

      final requestHeaders = headers ?? _defaultHeaders;

      try {
        if (_isHls(downloadUrl)) {
          await _downloadHls(
            download: download,
            url: downloadUrl,
            filePath: filePath,
            headers: requestHeaders,
            cancelToken: cancelToken,
          );
        } else {
          await _dio.download(
            downloadUrl,
            filePath,
            cancelToken: cancelToken,
            options: Options(headers: requestHeaders),
            onReceiveProgress: (received, total) {
              if (total != -1) {
                final progress = received / total;
                _progressControllers[downloadId]?.add(progress);

                final now = DateTime.now();
                if (now.difference(lastUpdate).inSeconds >= 1) {
                  lastUpdate = now;
                  final updatedDownload = download.copyWith(
                    totalBytes: total,
                    downloadedBytes: received,
                  );
                  _storage.updateDownload(updatedDownload);

                  _updateNotification(
                    downloadId.hashCode,
                    animeTitle,
                    'Episode $episodeNumber',
                    progress,
                  );
                }
              }
            },
            deleteOnError: false,
          );
        }

        if (subtitleUrl != null) {
          await _downloadSubtitle(subtitleUrl, filePath, requestHeaders);
        }
        // Keep intro/outro skip times with the video for offline playback.
        if (malId != null) {
          await AniSkipService.saveForDownload(filePath, malId, episodeNumber);
        }

        final completedDownload = download.copyWith(
          status: DownloadStatus.completed,
          filePath: filePath,
          totalBytes: File(filePath).lengthSync(),
          downloadedBytes: File(filePath).lengthSync(),
          completedAt: DateTime.now(),
        );

        await _storage.updateDownload(completedDownload);

        try {
          _progressControllers[downloadId]?.add(1.0);
          await _showCompletionNotification(
            downloadId.hashCode,
            animeTitle,
            'Episode $episodeNumber',
          );
        } catch (e) {
          debugPrint('Warning: Failed to show completion notification: $e');
        }

        _cleanup(downloadId);
        await _stopForegroundService();
        return completedDownload;
      } catch (e) {
        if (e is DioException && CancelToken.isCancel(e)) {
          final pausedDownload = download.copyWith(
            status: DownloadStatus.paused,
          );
          await _storage.updateDownload(pausedDownload);
          _cleanup(downloadId);
          return pausedDownload;
        } else {
          final failedDownload = download.copyWith(
            status: DownloadStatus.failed,
          );
          await _storage.updateDownload(failedDownload);

          // Don't delete file on error to allow retry/resume
          // if (File(filePath).existsSync()) {
          //   await File(filePath).delete();
          // }

          _cleanup(downloadId);
          rethrow;
        }
      }
    } finally {
      _processingIds.remove(downloadId);
      _processingEpisodes.remove(episodeKey);
    }
  }

  Future<void> resumeDownload(String downloadId) async {
    if (_processingIds.contains(downloadId)) return;
    _processingIds.add(downloadId);

    try {
      final download = _storage.getDownload(downloadId);
      if (download == null) return;
      
      // If not paused or failed, do nothing
      if (download.status != DownloadStatus.paused && 
          download.status != DownloadStatus.failed) {
        return;
      }

      if (_isHls(download.downloadUrl)) {
        await _resumeHls(download);
        return;
      }

      final filePath = await _filePathFor(download);
      final file = File(filePath);
      
      int existingBytes = 0;
      
      // For failed downloads, delete the existing file and start fresh
      // to avoid appending to corrupted data
      if (download.status == DownloadStatus.failed) {
        if (await file.exists()) {
          debugPrint('Deleting corrupted file for failed download: $filePath');
          await file.delete();
        }
        existingBytes = 0;
      } else if (await file.exists()) {
        existingBytes = await file.length();
      }

      final cancelToken = CancelToken();
      _cancelTokens[downloadId] = cancelToken;
      
      await _storage.updateDownload(download.copyWith(status: DownloadStatus.downloading));
      
      // Initialize progress stream if not exists
      if (!_progressControllers.containsKey(downloadId) || _progressControllers[downloadId]!.isClosed) {
        _progressControllers[downloadId] = StreamController<double>.broadcast();
      }

      try {
        await _startForegroundService();
        
        // Build headers - only include Range if resuming a partial download
        final headers = {
          'Referer': 'https://mkissa.to',
          'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0',
        };
        
        if (existingBytes > 0) {
          headers['Range'] = 'bytes=$existingBytes-';
        }
        
        final response = await _dio.get(
          download.downloadUrl,
          options: Options(
            responseType: ResponseType.stream,
            headers: headers,
          ),
          cancelToken: cancelToken,
        );

        // Use write mode if starting fresh, append if resuming
        final raf = await file.open(mode: existingBytes > 0 ? FileMode.append : FileMode.write);
        
        int receivedBytes = 0;
        int totalBytes = existingBytes + (int.parse(response.headers.value('content-length') ?? '0'));
        
        // Fallback to existing totalBytes if header missing and we have previous data
        if (totalBytes <= existingBytes && download.totalBytes > existingBytes) {
            totalBytes = download.totalBytes;
        }
        
        final contentRange = response.headers.value('content-range');
        if (contentRange != null) {
          final parts = contentRange.split('/');
          if (parts.length == 2 && parts[1] != '*') {
            totalBytes = int.parse(parts[1]);
          }
        }

        final stream = response.data.stream;
        DateTime lastUpdate = DateTime.now();

        await for (final chunk in stream) {
          await raf.writeFrom(chunk);
          receivedBytes += chunk.length as int;
          
          final currentTotal = existingBytes + receivedBytes;
          final rawProgress = totalBytes > 0 ? currentTotal / totalBytes : 0.0;
          final progress = rawProgress.clamp(0.0, 1.0);
          
          _progressControllers[downloadId]?.add(progress);

          // Update throttled (every 1 second)
          final now = DateTime.now();
          if (now.difference(lastUpdate).inSeconds >= 1) {
             lastUpdate = now;
             _storage.updateDownload(download.copyWith( // Stale download has Paused status!
              status: DownloadStatus.downloading, // Force correct status
              downloadedBytes: currentTotal,
              totalBytes: totalBytes,
            ));
             _updateNotification(
                downloadId.hashCode,
                download.animeTitle,
                'Episode ${download.episodeNumber}',
                progress,
              );
          }
        }
        
        await raf.close();

        final completedDownload = download.copyWith(
          status: DownloadStatus.completed,
          filePath: filePath,
          downloadedBytes: await file.length(),
          totalBytes: await file.length(), // Ensure total matches actual
          completedAt: DateTime.now(),
        );

        await _storage.updateDownload(completedDownload);
        _progressBarCompletion(downloadId, download.animeTitle, download.episodeNumber);
        
      } catch (e) {
        if (e is DioException && CancelToken.isCancel(e)) {
           await _storage.updateDownload(download.copyWith(status: DownloadStatus.paused));
        } else {
           await _storage.updateDownload(download.copyWith(status: DownloadStatus.failed));
        }
      } finally {
        _cleanup(downloadId);
        await _stopForegroundService();
      }
    } finally {
      _processingIds.remove(downloadId);
    }
  }

  static bool _isHls(String url) => url.contains('.m3u8');

  /// Where the subtitle for the video at [videoPath] is stored.
  static String subtitlePathFor(String videoPath) =>
      DownloadFiles.subtitlePathFor(videoPath);

  Future<void> _downloadHls({
    required Download download,
    required String url,
    required String filePath,
    required Map<String, String> headers,
    required CancelToken cancelToken,
  }) async {
    var lastUpdate = DateTime.now();
    await _hls.download(
      playlistUrl: url,
      outputPath: filePath,
      headers: headers,
      audioLanguage: download.quality.startsWith('dub') ? 'en' : 'ja',
      cancelToken: cancelToken,
      onProgress: (done, total, bytes) {
        final progress = done / total;
        _progressControllers[download.id]?.add(progress);

        final now = DateTime.now();
        if (now.difference(lastUpdate).inSeconds >= 1) {
          lastUpdate = now;
          _storage.updateDownload(download.copyWith(
            status: DownloadStatus.downloading,
            downloadedBytes: bytes,
            totalBytes: (bytes / progress).round(),
          ));
          _updateNotification(
            download.id.hashCode,
            download.animeTitle,
            'Episode ${download.episodeNumber}',
            progress,
          );
        }
      },
    );
  }

  /// Subtitles are optional: a failure here doesn't fail the download.
  Future<void> _downloadSubtitle(
      String url, String videoPath, Map<String, String> headers) async {
    try {
      await _dio.download(url, subtitlePathFor(videoPath),
          options: Options(headers: headers));
    } catch (e) {
      debugPrint('Warning: Failed to download subtitles: $e');
    }
  }

  /// HLS downloads can't resume by byte range and their stream URLs expire,
  /// so resolve a fresh stream and download it again.
  Future<void> _resumeHls(Download download) async {
    final filePath = await _filePathFor(download);
    final cancelToken = CancelToken();
    _cancelTokens[download.id] = cancelToken;

    await _storage.updateDownload(download.copyWith(status: DownloadStatus.downloading));
    if (!_progressControllers.containsKey(download.id) ||
        _progressControllers[download.id]!.isClosed) {
      _progressControllers[download.id] = StreamController<double>.broadcast();
    }

    try {
      await _startForegroundService();

      final result = await _animeApi.getEpisodeSources(
        download.episodeId,
        translationType: download.quality.startsWith('dub') ? 'dub' : 'sub',
      );
      final sources = List<Map<String, dynamic>>.from(
          (result?['sources'] as List?) ?? const []);
      if (sources.isEmpty) {
        throw StateError(_animeApi.lastSourceError ?? 'No sources found');
      }

      // The same quality as before: the label is e.g. "sub 720p", or just
      // "sub" for the best one.
      final height = int.tryParse(
          RegExp(r'(\d+)p').firstMatch(download.quality)?.group(1) ?? '');
      final source = sources[
          StreamSettings.pickSource(sources, height ?? StreamSettings.best)];
      final url = source['url'] as String;
      final headers =
          Map<String, String>.from((source['headers'] as Map?) ?? _defaultHeaders);
      await _downloadHls(
        download: download,
        url: url,
        filePath: filePath,
        headers: headers,
        cancelToken: cancelToken,
      );

      final subtitle = source['subtitle'] as String?;
      if (subtitle != null) await _downloadSubtitle(subtitle, filePath, headers);
      final malId = source['malId'] as String?;
      if (malId != null) {
        await AniSkipService.saveForDownload(
            filePath, malId, download.episodeNumber);
      }

      final size = await File(filePath).length();
      await _storage.updateDownload(download.copyWith(
        status: DownloadStatus.completed,
        downloadUrl: url,
        filePath: filePath,
        downloadedBytes: size,
        totalBytes: size,
        completedAt: DateTime.now(),
      ));
      _progressBarCompletion(download.id, download.animeTitle, download.episodeNumber);
    } catch (e) {
      final cancelled = e is DioException && CancelToken.isCancel(e);
      if (!cancelled) debugPrint('HLS download failed: $e');
      await _storage.updateDownload(download.copyWith(
          status: cancelled ? DownloadStatus.paused : DownloadStatus.failed));
    } finally {
      _cleanup(download.id);
      await _stopForegroundService();
    }
  }

  void _progressBarCompletion(String downloadId, String title, int ep) {
      try {
        _progressControllers[downloadId]?.add(1.0);
        _showCompletionNotification(
          downloadId.hashCode,
          title,
          'Episode $ep',
        );
      } catch (e) {
        debugPrint('Warning: Failed to show completion notification: $e');
      }
  }

  Future<void> pauseDownload(String downloadId) async {
    _cancelTokens[downloadId]?.cancel();
    final download = _storage.getDownload(downloadId);
    if (download != null) {
      await _storage.updateDownload(
        download.copyWith(status: DownloadStatus.paused),
      );
    }
  }

  /// Stops a running download and waits until it no longer touches its files
  /// or its record.
  Future<void> _stop(String downloadId) async {
    _cancelTokens[downloadId]?.cancel();
    for (var i = 0; i < 200 && _processingIds.contains(downloadId); i++) {
      await Future<void>.delayed(const Duration(milliseconds: 50));
    }
  }

  /// Deletes the partial file of a download that never finished.
  Future<void> _deletePartial(Download download) async {
    if (download.filePath != null) return;
    final root = await _getDownloadPath();
    final path = await _filePathFor(download);
    await HlsDownloader.deletePartial(path);
    // Another download may be about to write to the show's folder.
    if (!_storage
        .getAllDownloads()
        .any((d) => d.id != download.id && d.animeId == download.animeId)) {
      DownloadFiles.removeFolderIfEmpty(root, path);
    }
  }

  Future<void> cancelDownload(String downloadId) async {
    await _stop(downloadId);
    final download = _storage.getDownload(downloadId);

    if (download != null) {
      if (download.filePath != null && File(download.filePath!).existsSync()) {
        await File(download.filePath!).delete();
      }
      await _deletePartial(download);
      await _storage.updateDownload(
        download.copyWith(status: DownloadStatus.cancelled),
      );
    }

    _cleanup(downloadId);
  }

  Future<void> deleteDownload(String downloadId) async {
    await _stop(downloadId);
    final download = _storage.getDownload(downloadId);
    if (download != null) await _deletePartial(download);

    if (download != null && download.filePath != null) {
      final file = File(download.filePath!);
      if (await file.exists()) {
        await file.delete();
      }
      for (final sidecar in [
        subtitlePathFor(download.filePath!),
        AniSkipService.sidecarPathFor(download.filePath!),
      ]) {
        final file = File(sidecar);
        if (await file.exists()) await file.delete();
      }
    }

    await _storage.deleteDownload(downloadId);
    // Other records may be downloads about to write to the show's folder.
    if (download?.filePath != null &&
        !_storage.getAllDownloads().any((d) => d.animeId == download!.animeId)) {
      DownloadFiles.removeFolderIfEmpty(
          await _getDownloadPath(), download!.filePath!);
    }
    _cleanup(downloadId);
  }

  void _cleanup(String downloadId) {
    _cancelTokens.remove(downloadId);
    _progressControllers[downloadId]?.close();
    _progressControllers.remove(downloadId);
    _notifications.cancel(downloadId.hashCode);
  }

  Future<void> _updateNotification(
    int id,
    String title,
    String subtitle,
    double progress,
  ) async {
    final androidDetails = AndroidNotificationDetails(
      'downloads',
      'Downloads',
      channelDescription: 'Episode download progress',
      importance: Importance.low,
      priority: Priority.low,
      onlyAlertOnce: true,
      ongoing: true,
      autoCancel: false,
      showProgress: true,
      maxProgress: 100,
      progress: (progress * 100).toInt(),
    );

    await _notifications.show(
      id,
      title,
      '$subtitle - ${(progress * 100).toStringAsFixed(0)}%',
      NotificationDetails(android: androidDetails),
    );
  }

  Future<void> _showCompletionNotification(
    int id,
    String title,
    String subtitle,
  ) async {
    const androidDetails = AndroidNotificationDetails(
      'downloads',
      'Downloads',
      channelDescription: 'Episode download progress',
      importance: Importance.defaultImportance,
    );

    await _notifications.show(
      id,
      'Download Complete',
      '$title - $subtitle',
      const NotificationDetails(android: androidDetails),
    );
  }

  Future<int> getStorageUsed() async {
    final downloads = _storage.getCompletedDownloads();
    return downloads.fold<int>(0, (sum, d) => sum + d.totalBytes);
  }

  Future<void> clearAllDownloads() async {
    final downloads = _storage.getAllDownloads();
    for (final download in downloads) {
      await deleteDownload(download.id);
    }
  }
}
