import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../state/library.dart';
import '../util/format.dart';

/// Opens the "Save a link" dialog. Pre-fills from the clipboard when it holds a URL.
Future<void> showAddLinkDialog(BuildContext context, {String? initialUrl}) async {
  String? clip = initialUrl;
  if (clip == null) {
    try {
      final data = await Clipboard.getData(Clipboard.kTextPlain);
      final text = data?.text?.trim();
      if (text != null && looksLikeUrl(text)) clip = text;
    } catch (_) {
      // Clipboard access can be denied on web; just start empty.
    }
  }
  if (!context.mounted) return;
  await showDialog<void>(context: context, builder: (_) => _AddLinkDialog(initialUrl: clip ?? ''));
}

class _AddLinkDialog extends StatefulWidget {
  const _AddLinkDialog({required this.initialUrl});

  final String initialUrl;

  @override
  State<_AddLinkDialog> createState() => _AddLinkDialogState();
}

class _AddLinkDialogState extends State<_AddLinkDialog> {
  late final _url = TextEditingController(text: widget.initialUrl);
  final _note = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _url.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final url = _url.text.trim();
    if (url.isEmpty) {
      setState(() => _error = 'Paste or type a link');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final messenger = ScaffoldMessenger.of(context);
    final library = context.read<Library>();
    try {
      final (_, existed) = await library.save(url, note: _note.text);
      if (!mounted) return;
      Navigator.pop(context);
      messenger.showSnackBar(SnackBar(
        behavior: SnackBarBehavior.floating,
        content: Text(existed ? 'You already saved this link' : 'Saved. The summary will appear in a moment.'),
      ));
    } on ApiException catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.message;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Save a link'),
      content: SizedBox(
        width: 480,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: _url,
              autofocus: true,
              keyboardType: TextInputType.url,
              autocorrect: false,
              decoration: InputDecoration(
                labelText: 'Link',
                hintText: 'https://…',
                prefixIcon: const Icon(Icons.link),
                border: const OutlineInputBorder(),
                errorText: _error,
              ),
              onSubmitted: (_) => _save(),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _note,
              minLines: 1,
              maxLines: 4,
              decoration: const InputDecoration(
                labelText: 'Note (optional)',
                prefixIcon: Icon(Icons.edit_note),
                border: OutlineInputBorder(),
              ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: _busy ? null : () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(
          onPressed: _busy ? null : _save,
          child: _busy
              ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
              : const Text('Save'),
        ),
      ],
    );
  }
}
