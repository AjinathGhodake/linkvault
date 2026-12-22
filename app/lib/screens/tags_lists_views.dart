import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../state/library.dart';
import '../widgets/common.dart';
import 'home_screen.dart';

enum _ItemAction { rename, delete }

/// All tags with counts. AI-suggested tags are marked with a sparkle.
class TagsView extends StatefulWidget {
  const TagsView({super.key});

  @override
  State<TagsView> createState() => _TagsViewState();
}

class _TagsViewState extends State<TagsView> {
  String _filter = '';

  @override
  void initState() {
    super.initState();
    context.read<Library>().refreshCatalog();
  }

  Future<void> _action(Tag tag, _ItemAction action) async {
    final library = context.read<Library>();
    try {
      if (action == _ItemAction.rename) {
        final name = await promptText(context, title: 'Rename tag', initial: tag.name);
        if (name == null || name.trim().isEmpty) return;
        await library.api.renameTag(tag.id, name);
      } else {
        final ok = await confirmAction(
          context,
          title: 'Delete #${tag.name}?',
          body: 'The tag is removed from ${tag.count} link(s). The links stay.',
        );
        if (!ok) return;
        await library.api.deleteTag(tag.id);
      }
      library.changed();
    } on ApiException catch (e) {
      if (mounted) showMessage(context, e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final library = context.watch<Library>();
    final tags = library.tags.where((t) => t.name.contains(_filter.toLowerCase())).toList()
      ..sort((a, b) => b.count.compareTo(a.count));
    if (library.tags.isEmpty) {
      return const MessageView(
        icon: Icons.sell_outlined,
        title: 'No tags yet',
        body: 'Tags appear here as links are summarised, or when you add them yourself.',
      );
    }
    return Align(
      alignment: Alignment.topCenter,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 900),
        child: RefreshIndicator(
          onRefresh: library.refreshCatalog,
          child: ListView(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 48),
            children: [
              TextField(
                decoration: const InputDecoration(
                  prefixIcon: Icon(Icons.filter_list),
                  hintText: 'Filter tags',
                  border: OutlineInputBorder(),
                  isDense: true,
                ),
                onChanged: (v) => setState(() => _filter = v.trim()),
              ),
              const SizedBox(height: 12),
              for (final t in tags)
                ListTile(
                  leading: Icon(t.aiCount == t.count && t.count > 0 ? Icons.auto_awesome : Icons.sell_outlined),
                  title: Text('#${t.name}'),
                  subtitle: Text('${t.count} link${t.count == 1 ? '' : 's'}'),
                  onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
                    builder: (_) => FeedScreen(title: '#${t.name}', filter: FeedFilter(tagId: t.id)),
                  )),
                  trailing: PopupMenuButton<_ItemAction>(
                    onSelected: (a) => _action(t, a),
                    itemBuilder: (_) => const [
                      PopupMenuItem(value: _ItemAction.rename, child: Text('Rename / merge')),
                      PopupMenuItem(value: _ItemAction.delete, child: Text('Delete')),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// User-made collections of links.
class ListsView extends StatefulWidget {
  const ListsView({super.key});

  @override
  State<ListsView> createState() => _ListsViewState();
}

class _ListsViewState extends State<ListsView> {
  static const _icons = ['📁', '📚', '⭐', '💡', '🛠️', '🎓', '🍳', '✈️', '💼', '🎮', '🎵', '🧪'];

  @override
  void initState() {
    super.initState();
    context.read<Library>().refreshCatalog();
  }

  Future<(String, String)?> _editDialog({String name = '', String icon = '📁', required String title}) {
    final controller = TextEditingController(text: name);
    var chosen = icon;
    return showDialog<(String, String)>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setLocal) => AlertDialog(
          title: Text(title),
          content: SizedBox(
            width: 400,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: controller,
                  autofocus: true,
                  decoration: const InputDecoration(labelText: 'Name', border: OutlineInputBorder()),
                ),
                const SizedBox(height: 16),
                Wrap(
                  spacing: 4,
                  runSpacing: 4,
                  children: [
                    for (final i in _icons)
                      ChoiceChip(
                        label: Text(i, style: const TextStyle(fontSize: 18)),
                        selected: chosen == i,
                        onSelected: (_) => setLocal(() => chosen = i),
                      ),
                  ],
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
            FilledButton(
              onPressed: () {
                if (controller.text.trim().isEmpty) return;
                Navigator.pop(context, (controller.text.trim(), chosen));
              },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _create() async {
    final library = context.read<Library>();
    final result = await _editDialog(title: 'New list');
    if (result == null) return;
    try {
      await library.api.createList(result.$1, result.$2);
      await library.refreshCatalog();
    } on ApiException catch (e) {
      if (mounted) showMessage(context, e.message);
    }
  }

  Future<void> _action(BookmarkList list, _ItemAction action) async {
    final library = context.read<Library>();
    try {
      if (action == _ItemAction.rename) {
        final result = await _editDialog(title: 'Edit list', name: list.name, icon: list.icon);
        if (result == null) return;
        await library.api.updateList(list.id, name: result.$1, icon: result.$2);
      } else {
        final ok = await confirmAction(
          context,
          title: 'Delete “${list.name}”?',
          body: 'The ${list.count} link(s) in it stay in your library.',
        );
        if (!ok) return;
        await library.api.deleteList(list.id);
      }
      await library.refreshCatalog();
    } on ApiException catch (e) {
      if (mounted) showMessage(context, e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final library = context.watch<Library>();
    final lists = library.lists;
    return Scaffold(
      floatingActionButton: FloatingActionButton.extended(
        heroTag: 'new-list',
        onPressed: _create,
        icon: const Icon(Icons.create_new_folder_outlined),
        label: const Text('New list'),
      ),
      body: lists.isEmpty
          ? const MessageView(
              icon: Icons.folder_outlined,
              title: 'No lists yet',
              body: 'Group links into lists like “Weekend reading” or “Project research”.',
            )
          : Align(
              alignment: Alignment.topCenter,
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 900),
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(12, 12, 12, 96),
                  children: [
                    for (final l in lists)
                      ListTile(
                        leading: Text(l.icon, style: const TextStyle(fontSize: 26)),
                        title: Text(l.name),
                        subtitle: Text('${l.count} link${l.count == 1 ? '' : 's'}'),
                        onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
                          builder: (_) => FeedScreen(title: '${l.icon} ${l.name}', filter: FeedFilter(listId: l.id)),
                        )),
                        trailing: PopupMenuButton<_ItemAction>(
                          onSelected: (a) => _action(l, a),
                          itemBuilder: (_) => const [
                            PopupMenuItem(value: _ItemAction.rename, child: Text('Edit')),
                            PopupMenuItem(value: _ItemAction.delete, child: Text('Delete')),
                          ],
                        ),
                      ),
                  ],
                ),
              ),
            ),
    );
  }
}
