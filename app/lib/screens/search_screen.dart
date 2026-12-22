import 'dart:async';

import 'package:flutter/material.dart';

import '../api/models.dart';
import '../widgets/common.dart';
import 'feed_view.dart';

/// Full-text search across titles, summaries, notes and the saved page text.
class SearchScreen extends StatefulWidget {
  const SearchScreen({super.key});

  @override
  State<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends State<SearchScreen> {
  final _controller = TextEditingController();
  Timer? _debounce;
  String _query = '';

  @override
  void dispose() {
    _debounce?.cancel();
    _controller.dispose();
    super.dispose();
  }

  void _onChanged(String value) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), () {
      if (mounted) setState(() => _query = value.trim());
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: TextField(
          controller: _controller,
          autofocus: true,
          textInputAction: TextInputAction.search,
          decoration: const InputDecoration(hintText: 'Search your links', border: InputBorder.none),
          onChanged: _onChanged,
          onSubmitted: (v) => setState(() => _query = v.trim()),
        ),
        actions: [
          if (_controller.text.isNotEmpty)
            IconButton(
              tooltip: 'Clear',
              icon: const Icon(Icons.close),
              onPressed: () {
                _controller.clear();
                setState(() => _query = '');
              },
            ),
        ],
      ),
      body: _query.isEmpty
          ? const MessageView(
              icon: Icons.search,
              title: 'Search everything you saved',
              body: 'Matches titles, summaries, notes and the full text of each page.',
            )
          : FeedView(
              key: ValueKey(_query),
              filter: FeedFilter(q: _query),
              empty: MessageView(icon: Icons.search_off, title: 'No matches for “$_query”'),
            ),
    );
  }
}
