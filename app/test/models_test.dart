import 'package:flutter_test/flutter_test.dart';
import 'package:linkvault/api/models.dart';
import 'package:linkvault/state/session.dart';
import 'package:linkvault/util/format.dart';

void main() {
  group('Bookmark.fromJson', () {
    test('parses a full server bookmark', () {
      final b = Bookmark.fromJson({
        'id': 'b1',
        'url': 'https://example.com/a',
        'finalUrl': 'https://example.com/a?x=1',
        'title': 'A title',
        'description': null,
        'siteName': 'Example',
        'imageUrl': '/api/v1/assets/123',
        'summary': 'Short summary.',
        'keyPoints': ['one', 'two'],
        'summaryModel': 'gpt-5-mini',
        'note': '',
        'favourited': true,
        'archived': false,
        'crawlStatus': 'success',
        'summaryStatus': 'pending',
        'readingMinutes': 4,
        'wordCount': 900,
        'tags': [
          {'id': 't1', 'name': 'science', 'attachedBy': 'ai'},
          {'id': 't2', 'name': 'later', 'attachedBy': 'human'},
        ],
        'listIds': ['l1'],
        'createdAt': '2026-03-02T10:00:00.000Z',
      });
      expect(b.title, 'A title');
      expect(b.description, isNull);
      expect(b.note, isNull, reason: 'empty strings become null');
      expect(b.openUrl, 'https://example.com/a?x=1');
      expect(b.keyPoints, ['one', 'two']);
      expect(b.isProcessing, isTrue);
      expect(b.tags.first.byAi, isTrue);
      expect(b.tags.last.byAi, isFalse);
      expect(b.listIds, ['l1']);
      expect(b.createdAt.toUtc(), DateTime.utc(2026, 3, 2, 10));
    });

    test('falls back to the URL when there is no title', () {
      final b = Bookmark.fromJson({
        'id': 'b2',
        'url': 'https://example.com/b',
        'crawlStatus': 'failed',
        'summaryStatus': 'skipped',
        'createdAt': '2026-03-02T10:00:00.000Z',
      });
      expect(b.displayTitle, 'https://example.com/b');
      expect(b.crawlFailed, isTrue);
      expect(b.isProcessing, isFalse);
      expect(b.tags, isEmpty);
    });
  });

  test('FeedFilter.matches drops items that no longer belong', () {
    final b = Bookmark.fromJson({
      'id': 'b',
      'url': 'https://x.com',
      'archived': true,
      'favourited': false,
      'crawlStatus': 'success',
      'summaryStatus': 'success',
      'createdAt': '2026-01-01T00:00:00Z',
    });
    expect(FeedFilter.inbox.matches(b), isFalse);
    expect(FeedFilter.archive.matches(b), isTrue);
    expect(FeedFilter.favourites.matches(b), isFalse);
    expect(FeedFilter.inbox.toQuery()['archived'], 'false');
  });

  test('findUrl pulls the link out of shared text', () {
    expect(findUrl('Look at this https://example.com/a?b=1. via Reddit'), 'https://example.com/a?b=1');
    expect(findUrl('(https://example.com/x)'), 'https://example.com/x');
    expect(findUrl('no link here'), isNull);
  });

  test('looksLikeUrl', () {
    expect(looksLikeUrl('https://a.com/x'), isTrue);
    expect(looksLikeUrl('example.com/page'), isTrue);
    expect(looksLikeUrl('hello world'), isFalse);
    expect(looksLikeUrl('notaurl'), isFalse);
  });

  test('normaliseServerUrl', () {
    expect(Session.normaliseServerUrl('links.example.com/'), 'https://links.example.com');
    expect(Session.normaliseServerUrl('192.168.1.20:3000'), 'http://192.168.1.20:3000');
    expect(Session.normaliseServerUrl('localhost:3000'), 'http://localhost:3000');
    expect(Session.normaliseServerUrl(' https://x.io// '), 'https://x.io');
  });

  test('timeAgo', () {
    final now = DateTime(2026, 5, 10, 12);
    expect(timeAgo(now.subtract(const Duration(seconds: 5)), now: now), 'just now');
    expect(timeAgo(now.subtract(const Duration(minutes: 5)), now: now), '5m ago');
    expect(timeAgo(now.subtract(const Duration(hours: 3)), now: now), '3h ago');
    expect(timeAgo(now.subtract(const Duration(days: 2)), now: now), '2d ago');
    expect(timeAgo(DateTime(2026, 1, 3), now: now), '3 Jan 2026');
  });
}
