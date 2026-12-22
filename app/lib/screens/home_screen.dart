import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../state/library.dart';
import '../state/session.dart';
import '../util/format.dart';
import '../util/share_receiver.dart';
import '../widgets/add_link_dialog.dart';
import '../widgets/common.dart';
import 'feed_view.dart';
import 'search_screen.dart';
import 'settings_view.dart';
import 'tags_lists_views.dart';

enum Section { inbox, favourites, archive, tags, lists, settings }

class _Dest {
  const _Dest(this.section, this.label, this.icon, this.selectedIcon);
  final Section section;
  final String label;
  final IconData icon;
  final IconData selectedIcon;
}

const _destinations = [
  _Dest(Section.inbox, 'Inbox', Icons.inbox_outlined, Icons.inbox),
  _Dest(Section.favourites, 'Favourites', Icons.star_outline_rounded, Icons.star_rounded),
  _Dest(Section.archive, 'Archive', Icons.archive_outlined, Icons.archive),
  _Dest(Section.tags, 'Tags', Icons.sell_outlined, Icons.sell),
  _Dest(Section.lists, 'Lists', Icons.folder_outlined, Icons.folder),
  _Dest(Section.settings, 'Settings', Icons.settings_outlined, Icons.settings),
];

/// App shell: navigation rail on wide screens (web/tablet), drawer on phones.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  Section _section = Section.inbox;

  @override
  void initState() {
    super.initState();
    context.read<Library>().refreshCatalog();
    // After the first frame, so a share that arrives immediately can show a snackbar.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) ShareReceiver.listen(_saveShared);
    });
  }

  @override
  void dispose() {
    ShareReceiver.stop();
    super.dispose();
  }

  Future<void> _saveShared(String text) async {
    final url = findUrl(text);
    if (url == null) {
      if (mounted) showMessage(context, 'The shared text had no link in it');
      return;
    }
    try {
      final (_, existed) = await context.read<Library>().save(url);
      if (mounted) showMessage(context, existed ? 'Already saved' : 'Saved from share');
    } on ApiException catch (e) {
      if (mounted) showMessage(context, 'Could not save: ${e.message}');
    }
  }

  void _select(Section s) => setState(() => _section = s);

  String get _title => _destinations.firstWhere((d) => d.section == _section).label;

  Widget _body() => switch (_section) {
        Section.inbox => const FeedView(
            key: ValueKey('inbox'),
            filter: FeedFilter.inbox,
            empty: MessageView(
              icon: Icons.bookmark_add_outlined,
              title: 'Save your first link',
              body: 'Tap “Save link”, or share a page to Linkvault from any app. Each link gets a summary and tags.',
            ),
          ),
        Section.favourites => const FeedView(
            key: ValueKey('favourites'),
            filter: FeedFilter.favourites,
            empty: MessageView(
              icon: Icons.star_outline_rounded,
              title: 'No favourites yet',
              body: 'Tap the star on a link to keep it here.',
            ),
          ),
        Section.archive => const FeedView(
            key: ValueKey('archive'),
            filter: FeedFilter.archive,
            empty: MessageView(
              icon: Icons.archive_outlined,
              title: 'Archive is empty',
              body: 'Archive links you have finished reading.',
            ),
          ),
        Section.tags => const TagsView(),
        Section.lists => const ListsView(),
        Section.settings => const SettingsView(),
      };

  bool get _showFab => _section == Section.inbox || _section == Section.favourites;

  @override
  Widget build(BuildContext context) {
    final width = MediaQuery.sizeOf(context).width;
    final wide = width >= 840;
    final index = _destinations.indexWhere((d) => d.section == _section);
    final user = context.watch<Session>().user;

    final appBar = AppBar(
      title: Text(_title),
      actions: [
        IconButton(
          tooltip: 'Search',
          icon: const Icon(Icons.search),
          onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const SearchScreen())),
        ),
        const SizedBox(width: 4),
      ],
    );

    final fab = _showFab
        ? FloatingActionButton.extended(
            onPressed: () => showAddLinkDialog(context),
            icon: const Icon(Icons.add_link),
            label: const Text('Save link'),
          )
        : null;

    if (wide) {
      return Scaffold(
        appBar: appBar,
        floatingActionButton: fab,
        body: Row(
          children: [
            NavigationRail(
              extended: width >= 1100,
              selectedIndex: index,
              onDestinationSelected: (i) => _select(_destinations[i].section),
              leading: Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Icon(Icons.bookmarks_rounded, color: Theme.of(context).colorScheme.primary, size: 32),
              ),
              destinations: [
                for (final d in _destinations)
                  NavigationRailDestination(icon: Icon(d.icon), selectedIcon: Icon(d.selectedIcon), label: Text(d.label)),
              ],
            ),
            const VerticalDivider(width: 1),
            Expanded(child: _body()),
          ],
        ),
      );
    }

    return Scaffold(
      appBar: appBar,
      floatingActionButton: fab,
      drawer: NavigationDrawer(
        selectedIndex: index,
        onDestinationSelected: (i) {
          Navigator.pop(context); // close drawer
          _select(_destinations[i].section);
        },
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(28, 20, 16, 4),
            child: Text('Linkvault', style: Theme.of(context).textTheme.titleLarge),
          ),
          if (user != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(28, 0, 16, 12),
              child: Text(user.email, style: Theme.of(context).textTheme.bodySmall),
            ),
          for (final d in _destinations)
            NavigationDrawerDestination(icon: Icon(d.icon), selectedIcon: Icon(d.selectedIcon), label: Text(d.label)),
        ],
      ),
      body: _body(),
    );
  }
}

/// A full-screen feed for one tag or list.
class FeedScreen extends StatelessWidget {
  const FeedScreen({super.key, required this.title, required this.filter});

  final String title;
  final FeedFilter filter;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: FeedView(filter: filter),
    );
  }
}
