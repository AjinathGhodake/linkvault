import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:linkvault/api/api_client.dart';
import 'package:linkvault/api/models.dart';
import 'package:linkvault/screens/feed_view.dart';
import 'package:linkvault/state/library.dart';
import 'package:linkvault/state/session.dart';
import 'package:provider/provider.dart';

/// An in-memory stand-in for the server, holding three links.
class _Server {
  final links = {for (final id in ['a', 'b', 'c']) id: _json(id)};
  final calls = <String>[];
  final failDeletes = <String>{};

  static Map<String, dynamic> _json(String id) => {
        'id': id,
        'url': 'https://example.com/$id',
        'title': 'Link $id',
        'crawlStatus': 'success',
        'summaryStatus': 'success',
        'createdAt': '2026-01-01T00:00:00Z',
      };

  Future<http.Response> handle(http.Request r) async {
    final parts = r.url.pathSegments; // api, v1, bookmarks|tags|lists, id?, action?
    calls.add('${r.method} ${r.url.path}');
    if (parts[2] != 'bookmarks') return _ok({'items': []});
    if (parts.length == 3) return _ok({'items': links.values.toList()});
    final id = parts[3];
    if (r.method == 'DELETE') {
      if (failDeletes.contains(id)) return http.Response('{"error":"nope"}', 500);
      links.remove(id);
      return _ok({'ok': true});
    }
    if (parts.length == 5 && parts[4] == 'read') links[id]!['lastReadAt'] = '2026-03-05T10:00:00Z';
    return _ok({'bookmark': links[id]});
  }

  http.Response _ok(Object body) => http.Response(jsonEncode(body), 200);
}

class _Session extends Session {
  _Session(this._client);
  final ApiClient _client;
  @override
  ApiClient get api => _client;
}

Future<_Server> _pump(WidgetTester tester) async {
  final server = _Server();
  final session = _Session(ApiClient(baseUrl: 'http://test', client: MockClient(server.handle)));
  await tester.pumpWidget(MultiProvider(
    providers: [
      ChangeNotifierProvider<Session>.value(value: session),
      ChangeNotifierProvider(create: (_) => Library(session)),
    ],
    child: const MaterialApp(home: Scaffold(body: FeedView(filter: FeedFilter.inbox))),
  ));
  await tester.pumpAndSettle();
  return server;
}

void main() {
  testWidgets('long-press starts selecting, and the chosen links are deleted after confirming', (tester) async {
    final server = await _pump(tester);

    await tester.longPress(find.text('Link a'));
    await tester.pumpAndSettle();
    expect(find.text('1 selected'), findsOneWidget);

    await tester.tap(find.text('Link c'));
    await tester.pumpAndSettle();
    expect(find.text('2 selected'), findsOneWidget);
    expect(server.calls.where((c) => c.endsWith('/read')), isEmpty, reason: 'selecting is not reading');

    await tester.tap(find.byTooltip('Delete selected'));
    await tester.pumpAndSettle();
    expect(server.links, hasLength(3), reason: 'nothing is deleted before confirming');
    await tester.tap(find.widgetWithText(FilledButton, 'Delete'));
    await tester.pumpAndSettle();

    expect(server.links.keys, ['b']);
    expect(find.text('Link a'), findsNothing);
    expect(find.text('Link b'), findsOneWidget);
    expect(find.textContaining('selected'), findsNothing);
  });

  testWidgets('select all and cancel', (tester) async {
    final server = await _pump(tester);
    await tester.longPress(find.text('Link a'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Select all'));
    await tester.pumpAndSettle();
    expect(find.text('3 selected'), findsOneWidget);

    await tester.tap(find.byTooltip('Cancel selection'));
    await tester.pumpAndSettle();
    expect(find.textContaining('selected'), findsNothing);
    expect(server.links, hasLength(3));
  });

  testWidgets('links that could not be deleted stay selected', (tester) async {
    final server = await _pump(tester);
    server.failDeletes.add('b');
    await tester.longPress(find.text('Link a'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Link b'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Delete selected'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Delete'));
    await tester.pumpAndSettle();

    expect(server.links.keys, ['b', 'c']);
    expect(find.text('1 selected'), findsOneWidget);
    expect(find.text('Could not delete 1 link'), findsOneWidget);
  });

  testWidgets('opening a link records when it was read and shows the date', (tester) async {
    final server = await _pump(tester);
    expect(find.textContaining('Last read'), findsNothing);

    await tester.tap(find.text('Link a'));
    await tester.pumpAndSettle();
    expect(server.calls, contains('POST /api/v1/bookmarks/a/read'));

    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(find.text('Last read 5 Mar 2026'), findsOneWidget);
  });
}
