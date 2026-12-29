import 'package:AniVerse/services/raiden_api_service.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('Raiden sends one search action and resolves unique series links',
      () async {
    final client = Dio();
    final requests = <RequestOptions>[];
    client.interceptors.add(InterceptorsWrapper(onRequest: (options, handler) {
      requests.add(options);
      const card =
          '<li><a href="/series/show/"><div class="Title">Show <span class="TpTv">Serie</span></div></a></li>';
      final html = options.method == 'POST'
          ? '<ul class="ResultList">$card$card</ul><a href="/page/2/">Next</a>'
          : '<meta property="og:image" content="/cover.jpg"><video src="/stream.mp4"></video>';
      handler.resolve(Response<String>(
          requestOptions: options, data: html, statusCode: 200));
    }));
    final service = RaidenApiService(client: client);
    expect(await service.searchAdultAnime('  '), isEmpty);
    final results = await service.searchAdultAnime(' red & blue ');
    expect(requests.map((r) => r.uri.path),
        ['/wp-admin/admin-ajax.php', '/series/show/']);
    expect(requests.first.method, 'POST');
    expect(requests.first.data,
        {'action': 'action_search_suggest', 'term': 'red & blue'});
    expect(results.single['title'], 'Show');
    expect(results.single['thumbnail'], 'https://hanimes.org/cover.jpg');
    expect(results.single['download_url'], 'https://hanimes.org/stream.mp4');
  });
}
