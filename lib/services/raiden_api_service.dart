import 'package:dio/dio.dart';
import 'package:html/parser.dart' show parse;

class RaidenApiService {
  RaidenApiService({Dio? client})
      : _dio = client ??
            Dio(BaseOptions(
              headers: streamHeaders,
              connectTimeout: const Duration(seconds: 10),
              receiveTimeout: const Duration(seconds: 15),
            ));

  final Dio _dio;
  static final _site = Uri.https('hanimes.org', '/');

  static const Map<String, String> streamHeaders = {
    'User-Agent':
        'Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0',
  };

  Future<List<Map<String, dynamic>>> getAdultAnime({int page = 1}) async {
    final listing =
        page <= 1 ? _site : _site.resolve('/tag/hanime/page/$page/');
    return _resolve(await _read(listing), 'article.TPost');
  }

  Future<List<Map<String, dynamic>>> searchAdultAnime(String query) async {
    final term = query.trim();
    if (term.isEmpty) return [];

    // The site's live search action returns an HTML fragment with series links.
    final response = await _dio.postUri<String>(
      _site.resolve('/wp-admin/admin-ajax.php'),
      data: {'action': 'action_search_suggest', 'term': term},
      options: Options(
        contentType: Headers.formUrlEncodedContentType,
        responseType: ResponseType.plain,
      ),
    );
    return _resolve(response.data ?? '', '.ResultList li');
  }

  Future<String> _read(Uri url) async {
    final response = await _dio.getUri<String>(url,
        options: Options(responseType: ResponseType.plain));
    return response.data ?? '';
  }

  static String? _link(Uri base, String? value) {
    if (value == null || value.trim().isEmpty) return null;
    final uri = Uri.tryParse(value.trim());
    if (uri == null) return null;
    final resolved = base.resolveUri(uri);
    return resolved.scheme == 'https' && resolved.host.isNotEmpty
        ? resolved.toString()
        : null;
  }

  Future<List<Map<String, dynamic>>> _resolve(
      String html, String selector) async {
    final document = parse(html);
    final entries = <Map<String, dynamic>>[];
    final seen = <String>{};
    for (final card in document.querySelectorAll(selector)) {
      final anchor = card.querySelector('a[href]');
      final heading = anchor?.querySelector('.Title');
      heading?.querySelector('.TpTv')?.remove();
      final title = heading?.text.trim() ?? '';
      final url = _link(_site, anchor?.attributes['href']);
      if (title.isEmpty || url == null) continue;
      final page = Uri.parse(url);
      if (!{'hanimes.org', 'www.hanimes.org'}.contains(page.host) ||
          !RegExp(r'^/series/[^/]+/?$').hasMatch(page.path) ||
          page.path.startsWith('/series/ads-')) {
        continue;
      }
      // The existing cache derives IDs from the penultimate path segment.
      final path = page.path.endsWith('/') ? page.path : '${page.path}/';
      if (!seen.add(path)) continue;
      entries.add({
        'title': title,
        'page_url': _site.resolve(path).toString(),
        'thumbnail':
            _link(_site, anchor?.querySelector('img')?.attributes['src']),
      });
    }

    // Keep catalog order while limiting concurrent requests to the origin.
    final pending = entries.iterator;
    Future<void> worker() async {
      while (pending.moveNext()) {
        final entry = pending.current;
        final page = Uri.parse(entry['page_url'] as String);
        try {
          final detail = parse(await _read(page));
          entry['thumbnail'] ??= _link(
              page,
              detail
                  .querySelector('meta[property="og:image"]')
                  ?.attributes['content']);
          final source = detail.querySelector('video source[src], video[src]');
          final video = _link(page, source?.attributes['src']);
          if (video != null) entry['download_url'] = video;
        } on DioException {
          // A missing episode should not hide the rest of the page.
          continue;
        }
      }
    }

    await Future.wait(List.generate(6, (_) => worker()));
    return entries.where((entry) => entry.containsKey('download_url')).toList();
  }
}
