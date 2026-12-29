import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter/foundation.dart';
import '../models/anime_model.dart';
import '../services/anime_api_service.dart';
import '../services/raiden_api_service.dart';
import '../services/storage_service.dart';
import '../utils/raiden_data_converter.dart';
import '../models/episode_model.dart';
import './raiden_provider.dart';
import './storage_provider.dart';
import 'auth_provider.dart';
import 'local_settings_provider.dart';

// API Service Providers
final animeApiServiceProvider = Provider((ref) => AnimeApiService());
final raidenApiServiceProvider = Provider((ref) => RaidenApiService());

// Search Results Provider
final searchQueryProvider = StateProvider<String>((ref) => '');

final searchResultsProvider = FutureProvider.autoDispose<List<Anime>>((ref) async {
  final query = ref.watch(searchQueryProvider);
  final tag = RegExp(r'#raiden', caseSensitive: false);
  final term = query.replaceAll(tag, '').trim();
  if (term.isEmpty) return [];

  final local = ref.watch(localSettingsProvider);
  final prefs = ref.watch(userPreferencesProvider).valueOrNull;
  final allowAdult = prefs?['allowAdult'] == true || local['allowAdult'] == true;
  final api = ref.watch(animeApiServiceProvider);
  final raiden = ref.watch(raidenApiServiceProvider);
  var disposed = false;
  ref.onDispose(() => disposed = true);

  if (!allowAdult || !tag.hasMatch(query)) {
    final items = await api.searchAnime(term, allowAdult: allowAdult);
    if (disposed || items.isNotEmpty || !allowAdult) {
      return items;
    }
  }

  final result = await raiden.searchAdultAnime(term);
  if (disposed) return [];
  final storage = ref.read(storageServiceProvider);
  final additions = <String, Map<String, dynamic>>{};
  final items = <Anime>[];
  for (final entry in result) {
    final anime = RaidenDataConverter.fromRaidenResult(entry);
    items.add(anime);
    additions[anime.id] = entry;
    await storage.cacheRaidenData(anime.id, entry);
    if (disposed) return [];
  }
  if (additions.isNotEmpty) {
    final cache = ref.read(raidenAnimeDataProvider.notifier);
    cache.state = {...cache.state, ...additions};
  }
  return items;
});

// Anime Details Provider
final animeDetailsProvider =
    FutureProvider.family<Map<String, dynamic>?, String>((ref, animeId) async {
  
  // Raiden Unification: Handle Raiden IDs directly
  if (animeId.startsWith('raiden_')) {
    var raidenData = ref.watch(raidenAnimeDetailsProvider(animeId));
    
    // If not in memory cache, try loading from persistent storage
    if (raidenData == null) {
      final storage = ref.read(storageServiceProvider);
      raidenData = storage.getRaidenData(animeId);
      
      if (raidenData != null) {
        debugPrint('📦 Loaded Raiden data from storage for $animeId');
        // Update memory cache
        final cache = ref.read(raidenAnimeDataProvider.notifier);
        final currentCache = ref.read(raidenAnimeDataProvider);
        cache.state = {...currentCache, animeId: raidenData};
      }
    }
    
    if (raidenData != null) {
      final anime = RaidenDataConverter.fromRaidenResult(raidenData);
      // Construct a minimal Episode object (Raiden usually has one video per entry)
      // We'll create a single "Episode 1" for it.
      final dummyEpisode = Episode(
        id: animeId, // Reuse animeId as episodeId since it's 1:1 usually
        number: 1,
        title: anime.title,
      );
      
      return {
        'anime': anime,
        'episodes': [dummyEpisode],
      };
    }
    return null; 
  }

  final apiService = ref.watch(animeApiServiceProvider);
  return await apiService.getAnimeInfo(animeId);
});

/// An anime shown in a saved list (favorites, watchlist). Uses the local
/// cache, and fetches and caches the details when they're missing, e.g. when
/// the lists were restored from the cloud after a reinstall.
final listAnimeProvider =
    FutureProvider.family<Anime, String>((ref, animeId) async {
  final storage = ref.read(storageServiceProvider);
  final cached = storage.getCachedAnime(animeId);
  if (cached != null) return cached;

  final details = await ref.read(animeDetailsProvider(animeId).future);
  final anime = details?['anime'];
  if (anime is Anime) {
    await storage.cacheAnime(anime);
    return anime;
  }
  return Anime(id: animeId, title: 'Unavailable');
});

// Episode Sources Provider (legacy - uses 'sub' by default)
final episodeSourcesProvider =
    FutureProvider.family<Map<String, dynamic>?, String>(
        (ref, episodeId) async {
  final apiService = ref.watch(animeApiServiceProvider);
  return await apiService.getEpisodeSources(episodeId);
});

// Episode Sources Provider with Translation Type
final episodeSourcesWithTypeProvider = FutureProvider.family<
    Map<String, dynamic>?,
    ({String episodeId, String translationType})>((ref, params) async {
  
  if (params.episodeId.startsWith('raiden_')) {
    var raidenData = ref.watch(raidenAnimeDetailsProvider(params.episodeId));
    
    // Load from storage if not in memory
    if (raidenData == null) {
      final storage = ref.read(storageServiceProvider);
      raidenData = storage.getRaidenData(params.episodeId);
      if (raidenData != null) {
        debugPrint('📦 Loaded Raiden source from storage');
        final cache = ref.read(raidenAnimeDataProvider.notifier);
        final currentCache = ref.read(raidenAnimeDataProvider);
        cache.state = {...currentCache, params.episodeId: raidenData};
      }
    }
    
    if (raidenData != null && raidenData['download_url'] != null) {
      final String primaryUrl = raidenData['download_url'];
      
      // Generate fallback by replacing domain.city with domainvideo.city
      String fallbackUrl = primaryUrl;
      if (primaryUrl.contains('.city/')) {
        fallbackUrl = primaryUrl.replaceAll('.city/', 'video.city/');
      }
      
      debugPrint('🔞 Generating Raiden sources:');
      debugPrint('   Primary: $primaryUrl');
      debugPrint('   Fallback: $fallbackUrl');

      // Return in the format expected by video player. Raiden links are
      // direct files, so send no Referer that hotlink protection could reject.
      return {
        'sources': [
          {
            'url': primaryUrl,
            'quality': 'Primary Server',
            'isM3U8': false,
            'headers': RaidenApiService.streamHeaders,
          },
          {
            'url': fallbackUrl,
            'quality': 'Fallback Server',
            'isM3U8': false,
            'headers': RaidenApiService.streamHeaders,
          }
        ]
      };
    }

    // Without cached Raiden data there's nothing to play, and the id isn't
    // an AllAnime episode, so don't fall through to the regular lookup.
    ref.read(animeApiServiceProvider).lastSourceError =
        'This title\'s video link is no longer cached. Open it again from the Hentai list.';
    return null;
  }

  final apiService = ref.watch(animeApiServiceProvider);
  return await apiService.getEpisodeSources(params.episodeId,
      translationType: params.translationType);
});

// Latest Releases Provider
final latestReleasesProvider = FutureProvider.family<List<Map<String, dynamic>>,
    ({int page, List<String>? genres})>((ref, params) async {
  final apiService = ref.watch(animeApiServiceProvider);
  final raidenService = ref.watch(raidenApiServiceProvider);

  final localSettings = ref.watch(localSettingsProvider);
  final firebasePrefs = ref.watch(userPreferencesProvider).valueOrNull;

  final allowAdult = (firebasePrefs?['allowAdult'] == true) ||
      (localSettings['allowAdult'] == true);

  debugPrint(
      'Latest releases - allowAdult: $allowAdult, genres: ${params.genres}');

  // Check if "Hentai" genre is selected
  final hasHentaiFilter = params.genres?.contains('Hentai') ?? false;

  if (hasHentaiFilter && allowAdult) {
    // Fetch from Raiden API instead of AllAnime
    try {
      final raidenResults =
          await raidenService.getAdultAnime(page: params.page);

      // Cache Raiden data for video playback
      if (raidenResults.isNotEmpty) {
        final raidenDataCache = ref.read(raidenAnimeDataProvider.notifier);
        final currentCache = ref.read(raidenAnimeDataProvider);
        final updatedCache =
            Map<String, Map<String, dynamic>>.from(currentCache);
        final storage = ref.read(storageServiceProvider);

        for (var raidenData in raidenResults) {
          final anime = RaidenDataConverter.fromRaidenResult(raidenData);
          updatedCache[anime.id] = raidenData;
          // Persist to storage
          await storage.cacheRaidenData(anime.id, raidenData);
        }

        raidenDataCache.state = updatedCache;
      }

      // Convert to format expected by UI (List<Map<String, dynamic>>)
      return raidenResults.map((data) {
        final anime = RaidenDataConverter.fromRaidenResult(data);
        return {
          'id': anime.id,
          'title': anime.title,
          'image': anime.image,
          'source': 'raiden',
          'latestEpisode': 'Movie',
          'hasSubbed': true,
          'hasDubbed': false,
        };
      }).toList();
    } catch (e) {
      debugPrint('Error fetching from Raiden: $e');
      return [];
    }
  }

  // Original AllAnime logic for other genres
  return await apiService.getLatestReleases(
    page: params.page,
    allowAdult: allowAdult,
    genres: params.genres,
  );
});
