import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:AniVerse/services/hianime_service.dart';
import 'package:AniVerse/services/stream_settings.dart';

/// A tiny copy of the site: one show with episode 1, on any host in [up].
class _Site {
  _Site(this.up, {this.parked = const {}});

  final Set<String> up;
  final Set<String> parked;
  final requests = <String>[];

  late final client = MockClient((request) async {
    final uri = request.url;
    requests.add('${uri.host}${uri.path}');
    if (parked.contains(uri.host)) return http.Response('Buy this domain', 200);
    if (uri.host == 'embed.example') {
      return http.Response('window.__P="${_blob()}"', 200);
    }
    if (uri.host == 'cdn.example') {
      return http.Response(
          '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=9,RESOLUTION=1920x1080\nhi.m3u8\n'
          '#EXT-X-STREAM-INF:BANDWIDTH=3,RESOLUTION=1280x720\nmid.m3u8\n',
          200);
    }
    if (!up.contains(uri.host)) throw http.ClientException('down', uri);
    if (uri.path == '/search') {
      return http.Response(
          '<div class="film_list"><div class="film-detail"><h3 class="film-name">'
          '<a href="/watch/my-show-7" title="My Show"></a></h3></div></div>',
          200);
    }
    if (uri.path.contains('/episode/list/')) {
      return http.Response(
          jsonEncode({
            'html': '<a class="ep-item" data-number="1" data-id="55" '
                'href="/watch/my-show-7?ep=55"></a>'
          }),
          200);
    }
    final hash = base64.encode(utf8.encode('https://embed.example/mal/9/1'));
    return http.Response(
        jsonEncode({
          'html': '<div class="server-item" data-type="sub" '
              'data-server-name="ZokoAnime" data-hash="$hash"></div>'
        }),
        200);
  });

  static String _blob() {
    const key = 'otaku-embed-v1';
    final json = utf8.encode('{"src":"https://cdn.example/v/master.m3u8"}');
    return base64.encode([
      for (var i = 0; i < json.length; i++)
        json[i] ^ key.codeUnitAt(i % key.length),
    ]);
  }
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    ProviderAddresses.testClient =
        MockClient((_) async => http.Response('not found', 404));
  });

  var titleLookups = 0;
  Future<List<Map<String, dynamic>>> sources(HianimeService service,
          {String episode = '1'}) =>
      service.getSources(
        showId: 'show1',
        titles: () async {
          titleLookups++;
          return ['My Show'];
        },
        episodeNumber: episode,
        translationType: 'sub',
      );

  test('returns one source per quality, from high to low', () async {
    final found = await sources(HianimeService(client: _Site({'hianime.fm'}).client));
    expect(found.map((s) => s['quality']), ['1080p', '720p']);
    expect(found.first['url'], 'https://cdn.example/v/hi.m3u8');
    expect(found.first['malId'], '9');
    expect((found.first['headers'] as Map)['Referer'], 'https://embed.example/');
  });

  test('automatic mode skips dead and parked addresses and remembers', () async {
    SharedPreferences.setMockInitialValues({
      'provider_addresses': ['https://dead.example', 'https://parked.example'],
    });
    final site = _Site({'hianime.fm'}, parked: {'parked.example'});
    expect(await sources(HianimeService(client: site.client)), hasLength(2));
    expect(await ProviderAddresses.working(), 'https://hianime.fm');

    site.requests.clear();
    await sources(HianimeService(client: site.client));
    expect(site.requests.first, startsWith('hianime.fm'));
  });

  test('a new address from the list is used once the known ones fail', () async {
    ProviderAddresses.testClient = MockClient((_) async =>
        http.Response('{"hianime":["https://new.example"]}', 200));
    final site = _Site({'new.example'});
    expect(await sources(HianimeService(client: site.client)), hasLength(2));
    expect(await ProviderAddresses.working(), 'https://new.example');
  });

  test('a chosen address is the only one used', () async {
    await const StreamSettings(provider: 'https://mine.example').save();
    final site = _Site({'hianime.fm'});
    await expectLater(sources(HianimeService(client: site.client)),
        throwsA(isA<http.ClientException>()));
    expect(site.requests.every((r) => r.startsWith('mine.example')), isTrue);
  });

  test('a missing episode is reported without trying other addresses', () async {
    final site = _Site({'hianime.fm', 'hianime.at'});
    await expectLater(
        sources(HianimeService(client: site.client), episode: '99'),
        throwsA(isA<HianimeException>()));
    expect(site.requests.any((r) => r.startsWith('hianime.at')), isFalse);
  });

  test('a known show is not searched for again, even after a restart', () async {
    final site = _Site({'hianime.fm'});
    await sources(HianimeService(client: site.client));
    titleLookups = 0;
    site.requests.clear();
    await sources(HianimeService(client: site.client));
    expect(titleLookups, 0);
    expect(site.requests.any((r) => r.endsWith('/search')), isFalse);
  });

  test('pickSource takes the best quality that is not too high', () {
    final all = [
      for (final h in [1080, 720, 360]) {'height': h},
    ];
    expect(StreamSettings.pickSource(all, StreamSettings.best), 0);
    expect(StreamSettings.pickSource(all, 720), 1);
    expect(StreamSettings.pickSource(all, 480), 2);
    expect(StreamSettings.pickSource(all.sublist(0, 2), 360), 1);
    expect(StreamSettings.pickSource([{'quality': 'Auto'}], 720), 0);
  });

  test('normalize accepts addresses as people type them', () {
    expect(ProviderAddresses.normalize(' HiAnime.fm/home?x=1 '),
        'https://hianime.fm');
    for (final bad in ['', 'hianime', 'http://a.example', 'https://u:p@a.example',
        'file:///etc', 'a b.example']) {
      expect(ProviderAddresses.normalize(bad), isNull, reason: bad);
    }
  });

  test('only https addresses are taken from the list', () {
    expect(
        ProviderAddresses.parseList(
            '{"hianime":["https://a.example","http://b.example",3]}'),
        ['https://a.example']);
  });
}
