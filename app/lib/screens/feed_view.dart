import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../state/library.dart';
import '../widgets/bookmark_card.dart';
import '../widgets/common.dart';
import 'bookmark_detail_screen.dart';

/// A paginated list of bookmarks for one filter (inbox, favourites, a tag, a list, a search…).
class FeedView extends StatefulWidget {
  const FeedView({super.key, required this.filter, this.empty});

  final FeedFilter filter;

  /// Shown when there are no bookmarks in this view.
  final Widget? empty;

  @override
  State<FeedView> createState() => _FeedViewState();
}

class _FeedViewState extends State<FeedView> {
  final _scroll = ScrollController();
  List<Bookmark> _items = [];
  String? _cursor;
  bool _loading = false;
  bool _loadedOnce = false;
  String? _error;
  final _selected = <String>{};
  bool _deleting = false;
  Timer? _poll;
  late Library _library;
  int _seenRevision = 0;
  Bookmark? _seenUpdate;

  @override
  void initState() {
    super.initState();
    _library = context.read<Library>();
    _seenRevision = _library.revision;
    _seenUpdate = _library.lastUpdated;
    _library.addListener(_onLibraryChanged);
    _scroll.addListener(_onScroll);
    _reload();
  }

  @override
  void dispose() {
    _library.removeListener(_onLibraryChanged);
    _poll?.cancel();
    _scroll.dispose();
    super.dispose();
  }

  void _onLibraryChanged() {
    if (_library.revision != _seenRevision) {
      _seenRevision = _library.revision;
      _reload();
    } else if (_library.lastUpdated != null && !identical(_library.lastUpdated, _seenUpdate)) {
      _seenUpdate = _library.lastUpdated;
      _replace(_seenUpdate!);
    }
  }

  void _onScroll() {
    if (_scroll.position.extentAfter < 600) _loadMore();
  }

  Future<void> _reload() async {
    _cursor = null;
    await _fetch(reset: true);
  }

  Future<void> _loadMore() async {
    if (_cursor == null || _loading) return;
    await _fetch(reset: false);
  }

  Future<void> _fetch({required bool reset}) async {
    if (_loading && !reset) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final page = await _library.api.listBookmarks(widget.filter, cursor: reset ? null : _cursor);
      if (!mounted) return;
      setState(() {
        _items = reset ? page.items : [..._items, ...page.items];
        _cursor = page.nextCursor;
        _loadedOnce = true;
      });
      _schedulePoll();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  /// While any visible bookmark is still being fetched/summarised, refresh those items every few seconds.
  void _schedulePoll() {
    _poll?.cancel();
    final pending = _items.where((b) => b.isProcessing).take(10).toList();
    if (pending.isEmpty) return;
    _poll = Timer(const Duration(seconds: 3), () async {
      for (final b in pending) {
        try {
          final fresh = await _library.api.getBookmark(b.id);
          if (!mounted) return;
          _replace(fresh, poll: false);
        } on ApiException catch (_) {
          // Deleted or offline; try again next round.
        }
      }
      if (mounted) _schedulePoll();
    });
  }

  void _replace(Bookmark fresh, {bool poll = true}) {
    final i = _items.indexWhere((b) => b.id == fresh.id);
    if (i == -1) return;
    setState(() {
      if (widget.filter.q == null && !widget.filter.matches(fresh)) {
        _items.removeAt(i); // e.g. archived while viewing the inbox
      } else {
        _items[i] = fresh;
      }
    });
    if (poll) _schedulePoll();
  }

  Future<void> _toggleFavourite(Bookmark b) async {
    try {
      final updated = await _library.api.updateBookmark(b.id, favourited: !b.favourited);
      _library.updated(updated);
    } on ApiException catch (e) {
      if (mounted) showMessage(context, e.message);
    }
  }

  void _open(Bookmark b) {
    _library.markRead(b.id);
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => BookmarkDetailScreen(initial: b)));
  }

  void _toggleSelected(Bookmark b) => setState(() {
        if (!_selected.remove(b.id)) _selected.add(b.id);
      });

  Future<void> _deleteSelected() async {
    final ids = _selected.toList();
    final one = ids.length == 1;
    final ok = await confirmAction(
      context,
      title: one ? 'Delete this link?' : 'Delete ${ids.length} links?',
      body: '${one ? 'Its' : 'Their'} summaries, tags and saved text will be removed.',
    );
    if (!ok || !mounted) return;
    setState(() => _deleting = true);
    var failed = 0;
    for (final id in ids) {
      try {
        await _library.api.deleteBookmark(id);
        _selected.remove(id);
      } on ApiException catch (_) {
        failed++; // stays selected, so it can be retried
      }
    }
    _library.changed();
    if (!mounted) return;
    setState(() => _deleting = false);
    if (failed > 0) showMessage(context, 'Could not delete $failed ${failed == 1 ? 'link' : 'links'}');
  }

  Widget _selectionBar() {
    return Material(
      color: Theme.of(context).colorScheme.surfaceContainerHigh,
      child: Row(children: [
        IconButton(
          tooltip: 'Cancel selection',
          icon: const Icon(Icons.close),
          onPressed: _deleting ? null : () => setState(_selected.clear),
        ),
        Expanded(child: Text('${_selected.length} selected', style: Theme.of(context).textTheme.titleMedium)),
        IconButton(
          tooltip: 'Select all',
          icon: const Icon(Icons.select_all),
          onPressed: _deleting ? null : () => setState(() => _selected.addAll(_items.map((b) => b.id))),
        ),
        if (_deleting)
          const Padding(
            padding: EdgeInsets.all(12),
            child: SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2)),
          )
        else
          IconButton(tooltip: 'Delete selected', icon: const Icon(Icons.delete_outline), onPressed: _deleteSelected),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (!_loadedOnce && _loading) return const Center(child: CircularProgressIndicator());
    if (!_loadedOnce && _error != null) {
      return MessageView(
        icon: Icons.cloud_off,
        title: 'Could not load your links',
        body: _error,
        action: FilledButton.tonal(onPressed: _reload, child: const Text('Try again')),
      );
    }
    final selecting = _selected.isNotEmpty;
    final feed = RefreshIndicator(
      onRefresh: _reload,
      child: _items.isEmpty
          ? ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              children: [
                SizedBox(
                  height: 420,
                  child: widget.empty ??
                      const MessageView(icon: Icons.bookmark_border, title: 'Nothing here yet'),
                ),
              ],
            )
          : Align(
              alignment: Alignment.topCenter,
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 900),
                child: ListView.builder(
                  controller: _scroll,
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.only(top: 6, bottom: 96),
                  itemCount: _items.length + 1,
                  itemBuilder: (context, i) {
                    if (i == _items.length) {
                      if (_error != null) {
                        return Padding(
                          padding: const EdgeInsets.all(16),
                          child: Center(child: TextButton(onPressed: _loadMore, child: Text('$_error — tap to retry'))),
                        );
                      }
                      return _cursor != null
                          ? const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()))
                          : const SizedBox.shrink();
                    }
                    final b = _items[i];
                    return BookmarkCard(
                      key: ValueKey(b.id),
                      bookmark: b,
                      selected: selecting ? _selected.contains(b.id) : null,
                      onTap: () => selecting ? _toggleSelected(b) : _open(b),
                      onLongPress: () => _toggleSelected(b),
                      onToggleFavourite: () => _toggleFavourite(b),
                    );
                  },
                ),
              ),
            ),
    );
    // The back button leaves selection mode before it leaves the screen.
    return PopScope(
      canPop: !selecting,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && !_deleting) setState(_selected.clear);
      },
      child: Column(children: [
        if (selecting) _selectionBar(),
        Expanded(child: feed),
      ]),
    );
  }
}
