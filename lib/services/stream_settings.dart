import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

/// Where streams come from and at which quality, chosen on the Streaming
/// settings screen.
class StreamSettings {
  const StreamSettings({
    this.provider = automatic,
    this.streamHeight = best,
    this.downloadHeight = best,
  });

  /// Value of [provider] that uses the first address that works.
  static const automatic = 'auto';

  /// Quality value for the highest one available.
  static const best = 0;
  static const heights = [best, 720, 480, 360];

  static const _providerKey = 'stream_provider';
  static const _streamKey = 'stream_height';
  static const _downloadKey = 'download_height';

  /// [automatic] or the address of a site.
  final String provider;
  final int streamHeight;
  final int downloadHeight;

  static Future<StreamSettings> load() async {
    final prefs = await SharedPreferences.getInstance();
    return StreamSettings(
      provider: prefs.getString(_providerKey) ?? automatic,
      streamHeight: prefs.getInt(_streamKey) ?? best,
      downloadHeight: prefs.getInt(_downloadKey) ?? best,
    );
  }

  Future<void> save() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_providerKey, provider);
    await prefs.setInt(_streamKey, streamHeight);
    await prefs.setInt(_downloadKey, downloadHeight);
  }

  StreamSettings copyWith(
          {String? provider, int? streamHeight, int? downloadHeight}) =>
      StreamSettings(
        provider: provider ?? this.provider,
        streamHeight: streamHeight ?? this.streamHeight,
        downloadHeight: downloadHeight ?? this.downloadHeight,
      );

  static String heightLabel(int height) =>
      height == best ? 'Best available' : '${height}p';

  /// Index of the source to use for [height]: the best one that isn't higher,
  /// else the lowest. [sources] are ordered from high to low quality.
  static int pickSource(List<Map<String, dynamic>> sources, int height) {
    if (height == best || sources.isEmpty) return 0;
    final index = sources.indexWhere((s) {
      final h = s['height'];
      return h is int && h <= height;
    });
    if (index != -1) return index;
    return sources.last['height'] is int ? sources.length - 1 : 0;
  }
}

/// Known addresses of the streaming site, which moves from time to time.
///
/// `providers.json` in the app's repository can add addresses without an app
/// update. The list is only refreshed in the background or after every known
/// address failed, so it never delays playback that would have worked.
class ProviderAddresses {
  static const builtIn = ['https://hianime.fm', 'https://hianime.at'];

  static const _listUrls = [
    'https://raw.githubusercontent.com/abhishekpeddada/aniverse/main/providers.json',
    // Until the file is merged into main.
    'https://raw.githubusercontent.com/abhishekpeddada/aniverse/ccr-5db67aa9-m80746/providers.json',
  ];

  static const _listKey = 'provider_addresses';
  static const _checkedKey = 'provider_addresses_checked';
  static const _workingKey = 'provider_working_address';
  static const _maxAge = Duration(hours: 12);

  @visibleForTesting
  static http.Client? testClient;

  /// Turns what someone typed into `https://host`, or null if it isn't a
  /// usable address.
  static String? normalize(String input) {
    var text = input.trim();
    if (text.isEmpty) return null;
    if (!text.contains('://')) text = 'https://$text';
    final uri = Uri.tryParse(text);
    if (uri == null || uri.scheme != 'https' || uri.userInfo.isNotEmpty) {
      return null;
    }
    if (!RegExp(r'^[a-z0-9-]+(\.[a-z0-9-]+)+$').hasMatch(uri.host)) return null;
    return uri.origin;
  }

  /// Addresses to offer: the downloaded list, then the built-in ones.
  static Future<List<String>> presets() async {
    final prefs = await SharedPreferences.getInstance();
    return {...?prefs.getStringList(_listKey), ...builtIn}.toList();
  }

  /// Addresses to try, starting with the one that worked last.
  static Future<List<String>> candidates() async {
    final prefs = await SharedPreferences.getInstance();
    final checked = DateTime.fromMillisecondsSinceEpoch(
        prefs.getInt(_checkedKey) ?? 0);
    if (DateTime.now().difference(checked).abs() > _maxAge) {
      refresh().ignore();
    }
    final working = prefs.getString(_workingKey);
    return {if (working != null) working, ...await presets()}.toList();
  }

  static Future<String?> working() async =>
      (await SharedPreferences.getInstance()).getString(_workingKey);

  static Future<void> setWorking(String address) async {
    final prefs = await SharedPreferences.getInstance();
    if (prefs.getString(_workingKey) != address) {
      await prefs.setString(_workingKey, address);
    }
  }

  /// Downloads the list. Keeps the current one if that fails.
  static Future<void> refresh() async {
    for (final url in _listUrls) {
      try {
        final uri = Uri.parse(url);
        final response = await (testClient?.get(uri) ?? http.get(uri))
            .timeout(const Duration(seconds: 8));
        if (response.statusCode != 200) continue;
        final addresses = parseList(response.body);
        if (addresses.isEmpty) continue;
        final prefs = await SharedPreferences.getInstance();
        await prefs.setStringList(_listKey, addresses);
        await prefs.setInt(
            _checkedKey, DateTime.now().millisecondsSinceEpoch);
        return;
      } catch (e) {
        debugPrint('Could not update the provider list: $e');
      }
    }
  }

  @visibleForTesting
  static List<String> parseList(String body) {
    final json = jsonDecode(body);
    final list = json is Map ? json['hianime'] : null;
    if (list is! List) return const [];
    return list
        .whereType<String>()
        .map(normalize)
        .whereType<String>()
        .toSet()
        .toList();
  }
}
