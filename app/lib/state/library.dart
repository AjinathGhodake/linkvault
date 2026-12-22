import 'package:flutter/foundation.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import 'session.dart';

/// Shared library state: tags and lists (for navigation and pickers) plus a change counter
/// that tells open feeds to reload after something was added or edited elsewhere.
class Library extends ChangeNotifier {
  Library(this._session);

  final Session _session;

  List<Tag> tags = const [];
  List<BookmarkList> lists = const [];
  int revision = 0;

  /// The most recently changed bookmark, so feeds can patch it in place without a reload.
  Bookmark? lastUpdated;

  ApiClient get api => _session.api;

  Future<void> refreshCatalog() async {
    if (!_session.signedIn) return;
    try {
      final results = await Future.wait([api.tags(), api.lists()]);
      tags = results[0] as List<Tag>;
      lists = results[1] as List<BookmarkList>;
      notifyListeners();
    } on ApiException catch (_) {
      // Navigation still works without counts; feeds show their own errors.
    }
  }

  /// Something was added, deleted or imported: feeds reload from the first page.
  void changed() {
    revision++;
    notifyListeners();
    refreshCatalog();
  }

  /// One bookmark was edited: feeds replace it in place.
  void updated(Bookmark b) {
    lastUpdated = b;
    notifyListeners();
  }

  /// Records that the user opened a link. Silent on failure: reading must never be interrupted.
  Future<Bookmark?> markRead(String id) async {
    try {
      final fresh = await api.markRead(id);
      updated(fresh);
      return fresh;
    } on ApiException catch (_) {
      return null;
    }
  }

  /// Saves a link and returns (bookmark, alreadyExisted).
  Future<(Bookmark, bool)> save(String url, {String? note}) async {
    final result = await api.createBookmark(url, note: note);
    changed();
    return result;
  }
}
