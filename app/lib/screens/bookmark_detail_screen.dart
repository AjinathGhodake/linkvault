import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../state/library.dart';
import '../util/format.dart';
import '../widgets/common.dart';

class BookmarkDetailScreen extends StatefulWidget {
  const BookmarkDetailScreen({super.key, required this.initial});

  final Bookmark initial;

  @override
  State<BookmarkDetailScreen> createState() => _BookmarkDetailScreenState();
}

enum _MenuAction { refresh, resummarize, lists, copy, delete }

class _BookmarkDetailScreenState extends State<BookmarkDetailScreen> {
  late Bookmark _b = widget.initial;
  late final Library _library = context.read<Library>();
  Timer? _poll;
  bool _showFullText = false;

  ApiClient get _api => _library.api;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      _apply(await _api.getBookmark(_b.id), notify: false);
    } on ApiException catch (e) {
      if (mounted) showMessage(context, e.message);
    }
  }

  /// Shows a fresh copy, tells the feeds about it, and keeps polling while work is pending.
  void _apply(Bookmark fresh, {bool notify = true}) {
    if (!mounted) return;
    setState(() => _b = fresh);
    if (notify) _library.updated(fresh);
    _poll?.cancel();
    if (fresh.isProcessing) {
      _poll = Timer(const Duration(seconds: 3), () async {
        try {
          final next = await _api.getBookmark(_b.id);
          _apply(next, notify: !next.isProcessing);
        } on ApiException catch (_) {
          // Try again on the next manual refresh.
        }
      });
    }
  }

  Future<void> _run(Future<Bookmark> Function() action, {String? done}) async {
    try {
      _apply(await action());
      if (done != null && mounted) showMessage(context, done);
    } on ApiException catch (e) {
      if (mounted) showMessage(context, e.message);
    }
  }

  Future<void> _openLink() async {
    _library.markRead(_b.id).then((fresh) {
      if (fresh != null && mounted) setState(() => _b = fresh);
    });
    final ok = await launchUrl(Uri.parse(_b.openUrl), mode: LaunchMode.externalApplication);
    if (!ok && mounted) showMessage(context, 'Could not open the link');
  }

  Future<void> _editNote() async {
    final text = await promptText(context, title: 'Note', label: 'Your note', initial: _b.note ?? '', maxLines: 6);
    if (text == null) return;
    await _run(() => _api.updateBookmark(_b.id, note: text));
  }

  Future<void> _editTitle() async {
    final text = await promptText(context, title: 'Title', initial: _b.title ?? '');
    if (text == null) return;
    await _run(() => _api.updateBookmark(_b.id, title: text));
  }

  Future<void> _addTag() async {
    final text = await promptText(context, title: 'Add tags', label: 'Tags, separated by commas', confirm: 'Add');
    if (text == null) return;
    final names = text.split(',').map((s) => s.trim()).where((s) => s.isNotEmpty).toList();
    if (names.isEmpty) return;
    await _run(() => _api.editTags(_b.id, add: names));
    _library.refreshCatalog();
  }

  Future<void> _pickLists() async {
    await _library.refreshCatalog();
    if (!mounted) return;
    final lists = _library.lists;
    if (lists.isEmpty) {
      showMessage(context, 'Create a list first from the Lists page');
      return;
    }
    final selected = {..._b.listIds};
    final result = await showDialog<Set<String>>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setLocal) => AlertDialog(
          title: const Text('Lists'),
          content: SizedBox(
            width: 400,
            child: ListView(
              shrinkWrap: true,
              children: [
                for (final l in lists)
                  CheckboxListTile(
                    value: selected.contains(l.id),
                    title: Text('${l.icon}  ${l.name}'),
                    onChanged: (v) => setLocal(() => v == true ? selected.add(l.id) : selected.remove(l.id)),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(context, selected), child: const Text('Save')),
          ],
        ),
      ),
    );
    if (result == null) return;
    await _run(() => _api.setLists(_b.id, result.toList()));
    _library.refreshCatalog();
  }

  Future<void> _delete() async {
    final ok = await confirmAction(context, title: 'Delete this link?', body: 'Its summary, tags and saved text will be removed.');
    if (!ok) return;
    try {
      await _api.deleteBookmark(_b.id);
      _library.changed();
      if (mounted) Navigator.pop(context);
    } on ApiException catch (e) {
      if (mounted) showMessage(context, e.message);
    }
  }

  Future<void> _onMenu(_MenuAction action) async {
    switch (action) {
      case _MenuAction.refresh:
        await _run(() => _api.refreshBookmark(_b.id), done: 'Fetching the page again…');
      case _MenuAction.resummarize:
        await _run(() => _api.resummarize(_b.id), done: 'Writing a new summary…');
      case _MenuAction.lists:
        await _pickLists();
      case _MenuAction.copy:
        await Clipboard.setData(ClipboardData(text: _b.openUrl));
        if (mounted) showMessage(context, 'Link copied');
      case _MenuAction.delete:
        await _delete();
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final b = _b;
    final muted = theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant);
    final image = _api.absolute(b.imageUrl);
    final listNames = _library.lists.where((l) => b.listIds.contains(l.id)).map((l) => '${l.icon} ${l.name}').toList();

    return Scaffold(
      appBar: AppBar(
        actions: [
          IconButton(
            tooltip: b.favourited ? 'Remove from favourites' : 'Add to favourites',
            icon: Icon(b.favourited ? Icons.star_rounded : Icons.star_outline_rounded),
            color: b.favourited ? Colors.amber.shade700 : null,
            onPressed: () => _run(() => _api.updateBookmark(b.id, favourited: !b.favourited)),
          ),
          IconButton(
            tooltip: b.archived ? 'Move back to inbox' : 'Archive',
            icon: Icon(b.archived ? Icons.unarchive_outlined : Icons.archive_outlined),
            onPressed: () => _run(
              () => _api.updateBookmark(b.id, archived: !b.archived),
              done: b.archived ? 'Moved back to inbox' : 'Archived',
            ),
          ),
          PopupMenuButton<_MenuAction>(
            onSelected: _onMenu,
            itemBuilder: (context) => const [
              PopupMenuItem(value: _MenuAction.refresh, child: ListTile(leading: Icon(Icons.refresh), title: Text('Fetch page again'))),
              PopupMenuItem(value: _MenuAction.resummarize, child: ListTile(leading: Icon(Icons.auto_awesome), title: Text('New summary'))),
              PopupMenuItem(value: _MenuAction.lists, child: ListTile(leading: Icon(Icons.folder_outlined), title: Text('Add to lists'))),
              PopupMenuItem(value: _MenuAction.copy, child: ListTile(leading: Icon(Icons.copy), title: Text('Copy link'))),
              PopupMenuItem(value: _MenuAction.delete, child: ListTile(leading: Icon(Icons.delete_outline), title: Text('Delete'))),
            ],
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: Align(
          alignment: Alignment.topCenter,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 760),
            child: ListView(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 48),
              children: [
                if (image != null) ...[
                  ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: AspectRatio(aspectRatio: 1.91, child: NetImage(url: image)),
                  ),
                  const SizedBox(height: 16),
                ],
                Row(children: [
                  Favicon(url: _api.absolute(b.faviconUrl)),
                  const SizedBox(width: 8),
                  Expanded(child: Text(b.siteName ?? Uri.tryParse(b.url)?.host ?? '', style: muted)),
                ]),
                const SizedBox(height: 8),
                GestureDetector(
                  onLongPress: _editTitle,
                  child: SelectableText(b.displayTitle, style: theme.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w600)),
                ),
                const SizedBox(height: 8),
                Text(
                  [
                    if (b.author != null) b.author!,
                    if (b.readingMinutes != null) '${b.readingMinutes} min read',
                    'Saved ${formatDate(b.createdAt)}',
                    if (b.lastReadAt != null) 'Last read ${formatDate(b.lastReadAt!)}',
                  ].join(' · '),
                  style: muted,
                ),
                const SizedBox(height: 16),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  FilledButton.icon(onPressed: _openLink, icon: const Icon(Icons.open_in_new), label: const Text('Open link')),
                  OutlinedButton.icon(onPressed: _editTitle, icon: const Icon(Icons.title), label: const Text('Rename')),
                ]),
                const SizedBox(height: 20),
                _SummaryCard(
                  bookmark: b,
                  onRetry: () => _run(() => _api.resummarize(b.id)),
                  onRefetch: () => _run(() => _api.refreshBookmark(b.id)),
                ),
                const SizedBox(height: 20),
                Text('Tags', style: theme.textTheme.titleSmall),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final t in b.tags)
                      InputChip(
                        avatar: t.byAi ? const Icon(Icons.auto_awesome, size: 16) : null,
                        label: Text(t.name),
                        tooltip: t.byAi ? 'Suggested by AI' : null,
                        onDeleted: () => _run(() => _api.editTags(b.id, remove: [t.id])),
                      ),
                    ActionChip(avatar: const Icon(Icons.add, size: 18), label: const Text('Add tag'), onPressed: _addTag),
                  ],
                ),
                const SizedBox(height: 20),
                Row(children: [
                  Text('Lists', style: theme.textTheme.titleSmall),
                  const Spacer(),
                  TextButton(onPressed: _pickLists, child: const Text('Change')),
                ]),
                Text(listNames.isEmpty ? 'Not in any list' : listNames.join(',  '), style: muted),
                const SizedBox(height: 20),
                Row(children: [
                  Text('Note', style: theme.textTheme.titleSmall),
                  const Spacer(),
                  TextButton(onPressed: _editNote, child: Text(b.note == null ? 'Add' : 'Edit')),
                ]),
                if (b.note != null) SelectableText(b.note!) else Text('No note', style: muted),
                if (b.contentText != null) ...[
                  const SizedBox(height: 20),
                  const Divider(),
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text('Saved text', style: theme.textTheme.titleSmall),
                    subtitle: Text('${b.wordCount} words, kept in case the page changes or disappears', style: muted),
                    trailing: Icon(_showFullText ? Icons.expand_less : Icons.expand_more),
                    onTap: () => setState(() => _showFullText = !_showFullText),
                  ),
                  if (_showFullText)
                    SelectableText(
                      b.contentText!.length > 60000 ? '${b.contentText!.substring(0, 60000)}…' : b.contentText!,
                      style: theme.textTheme.bodyLarge?.copyWith(height: 1.6),
                    ),
                ],
                if (b.error != null && !b.isProcessing) ...[
                  const SizedBox(height: 20),
                  Text(b.error!, style: muted?.copyWith(color: theme.colorScheme.error)),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _SummaryCard extends StatelessWidget {
  const _SummaryCard({required this.bookmark, required this.onRetry, required this.onRefetch});

  final Bookmark bookmark;
  final VoidCallback onRetry;
  final VoidCallback onRefetch;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final b = bookmark;
    final scheme = theme.colorScheme;

    final List<Widget> body;
    if (b.isProcessing) {
      body = [
        const LinearProgressIndicator(),
        const SizedBox(height: 12),
        Text(b.crawlStatus == 'pending' ? 'Fetching the page…' : 'Writing the summary…'),
      ];
    } else if (b.summaryFailed || (b.summary == null && b.crawlFailed)) {
      body = [
        Text(b.crawlFailed ? 'The page could not be fetched.' : 'The summary could not be generated.'),
        const SizedBox(height: 8),
        Wrap(spacing: 8, children: [
          if (b.crawlFailed) FilledButton.tonal(onPressed: onRefetch, child: const Text('Fetch again')),
          FilledButton.tonal(onPressed: onRetry, child: const Text('Try summary again')),
        ]),
      ];
    } else if (b.summary == null) {
      body = [const Text('No summary for this link.')];
    } else {
      body = [
        SelectableText(b.summary!, style: theme.textTheme.bodyLarge?.copyWith(height: 1.5)),
        if (b.keyPoints.isNotEmpty) ...[
          const SizedBox(height: 12),
          for (final p in b.keyPoints)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Padding(
                  padding: const EdgeInsets.only(top: 7, right: 10),
                  child: Icon(Icons.circle, size: 6, color: scheme.primary),
                ),
                Expanded(child: SelectableText(p, style: theme.textTheme.bodyMedium?.copyWith(height: 1.45))),
              ]),
            ),
        ],
      ];
    }

    return Card(
      elevation: 0,
      color: scheme.secondaryContainer,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: DefaultTextStyle.merge(
          style: TextStyle(color: scheme.onSecondaryContainer),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(children: [
                Icon(Icons.auto_awesome, size: 18, color: scheme.onSecondaryContainer),
                const SizedBox(width: 8),
                Text('Summary', style: theme.textTheme.titleSmall?.copyWith(color: scheme.onSecondaryContainer)),
                const Spacer(),
                if (b.summaryModel != null && !b.isProcessing)
                  Text(
                    b.summaryModel == 'extractive' ? 'from the page' : b.summaryModel!,
                    style: theme.textTheme.labelSmall?.copyWith(color: scheme.onSecondaryContainer),
                  ),
              ]),
              const SizedBox(height: 12),
              ...body,
            ],
          ),
        ),
      ),
    );
  }
}
