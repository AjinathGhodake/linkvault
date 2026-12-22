// Data classes matching the Linkvault server's JSON.

String? _str(Object? v) => v is String && v.isNotEmpty ? v : null;

List<Map<String, dynamic>> _maps(Object? v) =>
    v is List ? v.whereType<Map<String, dynamic>>().toList() : const [];

class User {
  const User({required this.id, required this.email, required this.name, required this.role});

  final String id;
  final String email;
  final String name;
  final String role;

  bool get isAdmin => role == 'admin';

  factory User.fromJson(Map<String, dynamic> j) => User(
        id: j['id'] as String,
        email: j['email'] as String,
        name: j['name'] as String,
        role: (j['role'] as String?) ?? 'user',
      );

  Map<String, dynamic> toJson() => {'id': id, 'email': email, 'name': name, 'role': role};
}

class ServerInfo {
  const ServerInfo({
    required this.version,
    required this.signupsEnabled,
    required this.hasUsers,
    required this.aiProvider,
    this.aiModel,
  });

  final String version;
  final bool signupsEnabled;
  final bool hasUsers;
  final String aiProvider;
  final String? aiModel;

  bool get aiEnabled => aiProvider != 'none';

  factory ServerInfo.fromJson(Map<String, dynamic> j) {
    final ai = (j['ai'] as Map<String, dynamic>?) ?? const {};
    return ServerInfo(
      version: (j['version'] as String?) ?? '?',
      signupsEnabled: j['signupsEnabled'] == true,
      hasUsers: j['hasUsers'] == true,
      aiProvider: (ai['provider'] as String?) ?? 'none',
      aiModel: _str(ai['model']),
    );
  }
}

class BookmarkTag {
  const BookmarkTag({required this.id, required this.name, required this.attachedBy});

  final String id;
  final String name;
  final String attachedBy;

  bool get byAi => attachedBy == 'ai';

  factory BookmarkTag.fromJson(Map<String, dynamic> j) => BookmarkTag(
        id: j['id'] as String,
        name: j['name'] as String,
        attachedBy: (j['attachedBy'] as String?) ?? 'human',
      );
}

class Bookmark {
  const Bookmark({
    required this.id,
    required this.url,
    required this.favourited,
    required this.archived,
    required this.crawlStatus,
    required this.summaryStatus,
    required this.createdAt,
    this.finalUrl,
    this.title,
    this.description,
    this.siteName,
    this.author,
    this.imageUrl,
    this.faviconUrl,
    this.summary,
    this.summaryModel,
    this.note,
    this.error,
    this.contentText,
    this.lastReadAt,
    this.readingMinutes,
    this.wordCount = 0,
    this.keyPoints = const [],
    this.tags = const [],
    this.listIds = const [],
  });

  final String id;
  final String url;
  final String? finalUrl;
  final String? title;
  final String? description;
  final String? siteName;
  final String? author;
  final String? imageUrl;
  final String? faviconUrl;
  final String? summary;
  final String? summaryModel;
  final String? note;
  final String? error;
  final String? contentText;
  final int? readingMinutes;
  final int wordCount;
  final List<String> keyPoints;
  final bool favourited;
  final bool archived;
  final String crawlStatus;
  final String summaryStatus;
  final List<BookmarkTag> tags;
  final List<String> listIds;
  final DateTime createdAt;

  /// When the user last opened the link; null if never.
  final DateTime? lastReadAt;

  bool get isProcessing => crawlStatus == 'pending' || summaryStatus == 'pending';
  bool get crawlFailed => crawlStatus == 'failed';
  bool get summaryFailed => summaryStatus == 'failed';
  String get displayTitle => title ?? url;
  String get openUrl => finalUrl ?? url;

  factory Bookmark.fromJson(Map<String, dynamic> j) => Bookmark(
        id: j['id'] as String,
        url: j['url'] as String,
        finalUrl: _str(j['finalUrl']),
        title: _str(j['title']),
        description: _str(j['description']),
        siteName: _str(j['siteName']),
        author: _str(j['author']),
        imageUrl: _str(j['imageUrl']),
        faviconUrl: _str(j['faviconUrl']),
        summary: _str(j['summary']),
        summaryModel: _str(j['summaryModel']),
        note: _str(j['note']),
        error: _str(j['error']),
        contentText: _str(j['contentText']),
        readingMinutes: (j['readingMinutes'] as num?)?.toInt(),
        wordCount: (j['wordCount'] as num?)?.toInt() ?? 0,
        keyPoints: (j['keyPoints'] is List)
            ? (j['keyPoints'] as List).whereType<String>().toList()
            : const [],
        favourited: j['favourited'] == true,
        archived: j['archived'] == true,
        crawlStatus: (j['crawlStatus'] as String?) ?? 'pending',
        summaryStatus: (j['summaryStatus'] as String?) ?? 'pending',
        tags: _maps(j['tags']).map(BookmarkTag.fromJson).toList(),
        listIds: (j['listIds'] is List)
            ? (j['listIds'] as List).whereType<String>().toList()
            : const [],
        createdAt: DateTime.tryParse((j['createdAt'] as String?) ?? '')?.toLocal() ?? DateTime.now(),
        lastReadAt: DateTime.tryParse((j['lastReadAt'] as String?) ?? '')?.toLocal(),
      );
}

class BookmarkPage {
  const BookmarkPage({required this.items, this.nextCursor});

  final List<Bookmark> items;
  final String? nextCursor;

  factory BookmarkPage.fromJson(Map<String, dynamic> j) => BookmarkPage(
        items: _maps(j['items']).map(Bookmark.fromJson).toList(),
        nextCursor: _str(j['nextCursor']),
      );
}

class Tag {
  const Tag({required this.id, required this.name, required this.count, this.aiCount = 0});

  final String id;
  final String name;
  final int count;
  final int aiCount;

  factory Tag.fromJson(Map<String, dynamic> j) => Tag(
        id: j['id'] as String,
        name: j['name'] as String,
        count: (j['count'] as num?)?.toInt() ?? 0,
        aiCount: (j['aiCount'] as num?)?.toInt() ?? 0,
      );
}

class BookmarkList {
  const BookmarkList({required this.id, required this.name, required this.icon, required this.count});

  final String id;
  final String name;
  final String icon;
  final int count;

  factory BookmarkList.fromJson(Map<String, dynamic> j) => BookmarkList(
        id: j['id'] as String,
        name: j['name'] as String,
        icon: (j['icon'] as String?) ?? '📁',
        count: (j['count'] as num?)?.toInt() ?? 0,
      );
}

class ImportResult {
  const ImportResult({
    required this.format,
    required this.found,
    required this.imported,
    required this.skipped,
    required this.invalid,
  });

  final String format;
  final int found;
  final int imported;
  final int skipped;
  final int invalid;

  factory ImportResult.fromJson(Map<String, dynamic> j) => ImportResult(
        format: (j['format'] as String?) ?? '?',
        found: (j['found'] as num?)?.toInt() ?? 0,
        imported: (j['imported'] as num?)?.toInt() ?? 0,
        skipped: (j['skipped'] as num?)?.toInt() ?? 0,
        invalid: (j['invalid'] as num?)?.toInt() ?? 0,
      );
}

/// Filters for a bookmark feed. Exactly one "view" of the library.
class FeedFilter {
  const FeedFilter({this.q, this.tagId, this.listId, this.favourited, this.archived});

  final String? q;
  final String? tagId;
  final String? listId;
  final bool? favourited;
  final bool? archived;

  static const inbox = FeedFilter(archived: false);
  static const favourites = FeedFilter(favourited: true);
  static const archive = FeedFilter(archived: true);

  Map<String, String?> toQuery() => {
        'q': q,
        'tagId': tagId,
        'listId': listId,
        'favourited': favourited?.toString(),
        'archived': archived?.toString(),
      };

  /// Whether a bookmark belongs in this view (used to drop items after archive/unfavourite).
  bool matches(Bookmark b) {
    if (favourited != null && b.favourited != favourited) return false;
    if (archived != null && b.archived != archived) return false;
    if (tagId != null && !b.tags.any((t) => t.id == tagId)) return false;
    if (listId != null && !b.listIds.contains(listId)) return false;
    return true;
  }
}
