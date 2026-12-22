import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import 'models.dart';

class ApiException implements Exception {
  ApiException(this.status, this.message);

  /// HTTP status, or 0 when the server could not be reached.
  final int status;
  final String message;

  bool get isNetwork => status == 0;

  @override
  String toString() => message;
}

class AuthResult {
  const AuthResult(this.token, this.user);
  final String token;
  final User user;
}

/// Thin wrapper over the Linkvault REST API (see server/README for the endpoint list).
class ApiClient {
  ApiClient({required this.baseUrl, this.token, this.onUnauthorized, http.Client? client})
      : _http = client ?? http.Client();

  /// e.g. https://links.example.com (no trailing slash).
  final String baseUrl;
  String? token;

  /// Called when an authenticated request gets HTTP 401 (token revoked or expired).
  void Function()? onUnauthorized;
  final http.Client _http;

  static const _timeout = Duration(seconds: 30);

  /// Turns a server-relative asset path (/api/v1/assets/…) into a full URL.
  String? absolute(String? path) {
    if (path == null) return null;
    if (path.startsWith('http://') || path.startsWith('https://')) return path;
    return '$baseUrl$path';
  }

  Uri _uri(String path, [Map<String, String?>? query]) {
    final params = <String, String>{};
    query?.forEach((k, v) {
      if (v != null && v.isNotEmpty) params[k] = v;
    });
    final uri = Uri.parse('$baseUrl$path');
    return params.isEmpty ? uri : uri.replace(queryParameters: params);
  }

  Future<dynamic> _send(String method, String path, {Object? body, Map<String, String?>? query}) async {
    final req = http.Request(method, _uri(path, query));
    if (token != null) req.headers['authorization'] = 'Bearer $token';
    if (body != null) {
      req.headers['content-type'] = 'application/json';
      req.body = jsonEncode(body);
    }
    return _handle(() => _http.send(req));
  }

  Future<dynamic> _handle(Future<http.StreamedResponse> Function() send) async {
    http.Response res;
    try {
      res = await http.Response.fromStream(await send().timeout(_timeout));
    } on TimeoutException {
      throw ApiException(0, 'The server took too long to respond');
    } catch (_) {
      throw ApiException(0, 'Could not reach the server. Check the address and your connection.');
    }
    final text = utf8.decode(res.bodyBytes, allowMalformed: true);
    dynamic data;
    if (text.isNotEmpty) {
      try {
        data = jsonDecode(text);
      } catch (_) {
        data = null;
      }
    }
    if (res.statusCode >= 400) {
      if (res.statusCode == 401 && token != null) onUnauthorized?.call();
      final message = (data is Map && data['error'] is String)
          ? data['error'] as String
          : 'Request failed (HTTP ${res.statusCode})';
      throw ApiException(res.statusCode, message);
    }
    if (data == null && text.isNotEmpty) {
      throw ApiException(res.statusCode, 'This does not look like a Linkvault server');
    }
    return data;
  }

  Map<String, dynamic> _map(dynamic data) =>
      data is Map<String, dynamic> ? data : throw ApiException(0, 'Unexpected reply from server');

  // ---- Server & auth ----

  Future<ServerInfo> serverInfo() async => ServerInfo.fromJson(_map(await _send('GET', '/api/v1/server-info')));

  Future<AuthResult> login(String email, String password, String deviceName) async {
    final j = _map(await _send('POST', '/api/v1/auth/login',
        body: {'email': email, 'password': password, 'deviceName': deviceName}));
    return AuthResult(j['token'] as String, User.fromJson(j['user'] as Map<String, dynamic>));
  }

  Future<AuthResult> register(String name, String email, String password, String deviceName) async {
    final j = _map(await _send('POST', '/api/v1/auth/register',
        body: {'name': name, 'email': email, 'password': password, 'deviceName': deviceName}));
    return AuthResult(j['token'] as String, User.fromJson(j['user'] as Map<String, dynamic>));
  }

  Future<User> me() async =>
      User.fromJson(_map(await _send('GET', '/api/v1/auth/me'))['user'] as Map<String, dynamic>);

  Future<void> logout() async => _send('POST', '/api/v1/auth/logout');

  // ---- Bookmarks ----

  Future<BookmarkPage> listBookmarks(FeedFilter filter, {String? cursor, int limit = 30}) async {
    final query = {...filter.toQuery(), 'cursor': cursor, 'limit': '$limit'};
    return BookmarkPage.fromJson(_map(await _send('GET', '/api/v1/bookmarks', query: query)));
  }

  Bookmark _bookmark(dynamic data) => Bookmark.fromJson(_map(data)['bookmark'] as Map<String, dynamic>);

  Future<Bookmark> getBookmark(String id) async => _bookmark(await _send('GET', '/api/v1/bookmarks/$id'));

  /// Returns the bookmark and whether it had already been saved before.
  Future<(Bookmark, bool)> createBookmark(String url, {String? note, List<String>? tags, String? listId}) async {
    final data = _map(await _send('POST', '/api/v1/bookmarks', body: {
      'url': url,
      if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
      if (tags != null && tags.isNotEmpty) 'tags': tags,
      if (listId != null) 'listId': listId,
    }));
    return (_bookmark(data), data['alreadyExists'] == true);
  }

  /// Pass only the fields to change. Use an empty string to clear title/note.
  Future<Bookmark> updateBookmark(String id, {String? title, String? note, bool? favourited, bool? archived}) async {
    return _bookmark(await _send('PATCH', '/api/v1/bookmarks/$id', body: {
      if (title != null) 'title': title,
      if (note != null) 'note': note,
      if (favourited != null) 'favourited': favourited,
      if (archived != null) 'archived': archived,
    }));
  }

  Future<void> deleteBookmark(String id) async => _send('DELETE', '/api/v1/bookmarks/$id');

  Future<Bookmark> markRead(String id) async => _bookmark(await _send('POST', '/api/v1/bookmarks/$id/read'));

  Future<Bookmark> refreshBookmark(String id) async => _bookmark(await _send('POST', '/api/v1/bookmarks/$id/refresh'));

  Future<Bookmark> resummarize(String id) async => _bookmark(await _send('POST', '/api/v1/bookmarks/$id/summarize'));

  Future<Bookmark> editTags(String id, {List<String> add = const [], List<String> remove = const []}) async =>
      _bookmark(await _send('POST', '/api/v1/bookmarks/$id/tags', body: {'add': add, 'remove': remove}));

  Future<Bookmark> setLists(String id, List<String> listIds) async =>
      _bookmark(await _send('PUT', '/api/v1/bookmarks/$id/lists', body: {'listIds': listIds}));

  // ---- Tags ----

  Future<List<Tag>> tags() async {
    final items = _map(await _send('GET', '/api/v1/tags'))['items'] as List;
    return items.whereType<Map<String, dynamic>>().map(Tag.fromJson).toList();
  }

  Future<void> renameTag(String id, String name) async => _send('PATCH', '/api/v1/tags/$id', body: {'name': name});

  Future<void> deleteTag(String id) async => _send('DELETE', '/api/v1/tags/$id');

  // ---- Lists ----

  Future<List<BookmarkList>> lists() async {
    final items = _map(await _send('GET', '/api/v1/lists'))['items'] as List;
    return items.whereType<Map<String, dynamic>>().map(BookmarkList.fromJson).toList();
  }

  Future<void> createList(String name, String icon) async =>
      _send('POST', '/api/v1/lists', body: {'name': name, 'icon': icon});

  Future<void> updateList(String id, {String? name, String? icon}) async => _send('PATCH', '/api/v1/lists/$id', body: {
        if (name != null) 'name': name,
        if (icon != null) 'icon': icon,
      });

  Future<void> deleteList(String id) async => _send('DELETE', '/api/v1/lists/$id');

  // ---- Import ----

  Future<ImportResult> importFile(List<int> bytes, String filename) async {
    final req = http.MultipartRequest('POST', _uri('/api/v1/import'));
    if (token != null) req.headers['authorization'] = 'Bearer $token';
    req.files.add(http.MultipartFile.fromBytes('file', bytes, filename: filename));
    return ImportResult.fromJson(_map(await _handle(() => _http.send(req))));
  }
}
