import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../api/models.dart';
import '../state/session.dart';
import '../util/format.dart';
import 'common.dart';

class BookmarkCard extends StatelessWidget {
  const BookmarkCard({
    super.key,
    required this.bookmark,
    required this.onTap,
    this.onLongPress,
    this.onToggleFavourite,
    this.selected,
  });

  final Bookmark bookmark;
  final VoidCallback onTap;
  final VoidCallback? onLongPress;
  final VoidCallback? onToggleFavourite;

  /// Null outside selection mode; otherwise whether this card is ticked.
  final bool? selected;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final api = context.read<Session>().api;
    final b = bookmark;
    final muted = theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant);
    final wide = MediaQuery.sizeOf(context).width >= 600;
    final thumb = api.absolute(b.imageUrl);

    Widget summary;
    if (b.summary != null) {
      summary = Text(b.summary!, maxLines: 3, overflow: TextOverflow.ellipsis, style: theme.textTheme.bodyMedium);
    } else if (b.isProcessing) {
      summary = Row(children: [
        const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2)),
        const SizedBox(width: 8),
        Text(b.crawlStatus == 'pending' ? 'Fetching page…' : 'Writing summary…', style: muted),
      ]);
    } else if (b.crawlFailed) {
      summary = Text('Could not fetch this page', style: muted?.copyWith(color: theme.colorScheme.error));
    } else {
      summary = Text(b.description ?? '', maxLines: 2, overflow: TextOverflow.ellipsis, style: muted);
    }

    return Card(
      clipBehavior: Clip.antiAlias,
      margin: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      color: selected == true ? theme.colorScheme.secondaryContainer : null,
      child: InkWell(
        onTap: onTap,
        onLongPress: onLongPress,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 8, 12),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      Favicon(url: api.absolute(b.faviconUrl), size: 14),
                      const SizedBox(width: 6),
                      Flexible(
                        child: Text(
                          [b.siteName, timeAgo(b.createdAt)].whereType<String>().join(' · '),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: muted,
                        ),
                      ),
                      if (b.readingMinutes != null) Text(' · ${b.readingMinutes} min', style: muted),
                    ]),
                    const SizedBox(height: 6),
                    Text(
                      b.displayTitle,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 6),
                    summary,
                    if (b.tags.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        children: [for (final t in b.tags.take(5)) _MiniTag(tag: t)],
                      ),
                    ],
                    if (b.lastReadAt != null) ...[
                      const SizedBox(height: 8),
                      Text('Last read ${formatDate(b.lastReadAt!)}', style: muted),
                    ],
                  ],
                ),
              ),
              if (thumb != null && wide) ...[
                const SizedBox(width: 12),
                ClipRRect(
                  borderRadius: BorderRadius.circular(8),
                  child: SizedBox(width: 112, height: 84, child: NetImage(url: thumb)),
                ),
              ],
              if (selected != null)
                Checkbox(value: selected, onChanged: (_) => onTap())
              else
                IconButton(
                  tooltip: b.favourited ? 'Remove from favourites' : 'Add to favourites',
                  icon: Icon(b.favourited ? Icons.star_rounded : Icons.star_outline_rounded),
                  color: b.favourited ? Colors.amber.shade700 : theme.colorScheme.onSurfaceVariant,
                  onPressed: onToggleFavourite,
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _MiniTag extends StatelessWidget {
  const _MiniTag({required this.tag});

  final BookmarkTag tag;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: tag.byAi ? scheme.secondaryContainer : scheme.tertiaryContainer,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Text(
        '#${tag.name}',
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: tag.byAi ? scheme.onSecondaryContainer : scheme.onTertiaryContainer,
            ),
      ),
    );
  }
}
