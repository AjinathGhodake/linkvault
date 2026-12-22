import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../state/library.dart';
import '../state/session.dart';
import '../widgets/common.dart';

class SettingsView extends StatefulWidget {
  const SettingsView({super.key});

  @override
  State<SettingsView> createState() => _SettingsViewState();
}

class _SettingsViewState extends State<SettingsView> {
  ServerInfo? _info;
  bool _importing = false;

  @override
  void initState() {
    super.initState();
    _info = context.read<Session>().serverInfo;
    _refreshInfo();
  }

  Future<void> _refreshInfo() async {
    try {
      final info = await context.read<Session>().api.serverInfo();
      if (mounted) setState(() => _info = info);
    } on ApiException catch (_) {
      // Offline: show what we have.
    }
  }

  Future<void> _import() async {
    final library = context.read<Library>();
    FilePickerResult? picked;
    try {
      picked = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: const ['html', 'htm', 'json', 'txt', 'csv'],
        withData: true,
      );
    } catch (e) {
      if (mounted) showMessage(context, 'Could not open the file picker: $e');
      return;
    }
    final file = picked?.files.single;
    final bytes = file?.bytes;
    if (file == null || bytes == null) return;
    setState(() => _importing = true);
    try {
      final r = await library.api.importFile(bytes, file.name);
      library.changed();
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Import finished'),
          content: Text(
            'Found ${r.found} link(s) in the ${r.format} file.\n\n'
            '• ${r.imported} added\n'
            '• ${r.skipped} already saved\n'
            '${r.invalid > 0 ? '• ${r.invalid} skipped (not valid links)\n' : ''}'
            '\nSummaries are generated in the background, newest links first.',
          ),
          actions: [FilledButton(onPressed: () => Navigator.pop(context), child: const Text('OK'))],
        ),
      );
    } on ApiException catch (e) {
      if (mounted) showMessage(context, 'Import failed: ${e.message}');
    } finally {
      if (mounted) setState(() => _importing = false);
    }
  }

  Future<void> _signOut() async {
    final ok = await confirmAction(context, title: 'Sign out?', body: 'You can sign back in any time.', confirm: 'Sign out');
    if (!ok || !mounted) return;
    await context.read<Session>().signOut();
  }

  @override
  Widget build(BuildContext context) {
    final session = context.watch<Session>();
    final theme = Theme.of(context);
    final user = session.user;
    final info = _info;
    final aiText = info == null
        ? 'Unknown'
        : info.aiEnabled
            ? '${info.aiProvider} · ${info.aiModel ?? 'default model'}'
            : 'Off — summaries use the page description. Set AI_PROVIDER on the server to turn on AI summaries and tags.';

    return Align(
      alignment: Alignment.topCenter,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 720),
        child: ListView(
          padding: const EdgeInsets.symmetric(vertical: 12),
          children: [
            _Header('Account', theme),
            ListTile(
              leading: const Icon(Icons.person_outline),
              title: Text(user?.name ?? ''),
              subtitle: Text('${user?.email ?? ''}${user?.isAdmin == true ? ' · admin' : ''}'),
            ),
            ListTile(
              leading: const Icon(Icons.logout),
              title: const Text('Sign out'),
              onTap: _signOut,
            ),
            const Divider(),
            _Header('Server', theme),
            ListTile(
              leading: const Icon(Icons.dns_outlined),
              title: Text(session.serverUrl ?? ''),
              subtitle: Text(info == null ? 'Checking…' : 'Linkvault ${info.version}'),
            ),
            ListTile(
              leading: const Icon(Icons.auto_awesome),
              title: const Text('AI summaries'),
              subtitle: Text(aiText),
            ),
            const Divider(),
            _Header('Import', theme),
            ListTile(
              leading: _importing
                  ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2))
                  : const Icon(Icons.file_upload_outlined),
              title: const Text('Import bookmarks'),
              subtitle: const Text(
                'From Karakeep, Chrome, Firefox, Safari, Pocket or Raindrop (bookmarks .html), '
                'a Karakeep/Omnivore .json export, or a .txt file with one link per line.',
              ),
              onTap: _importing ? null : _import,
            ),
            const Divider(),
            _Header('About', theme),
            const ListTile(
              leading: Icon(Icons.info_outline),
              title: Text('Linkvault app 0.1.0'),
              subtitle: Text('Self-hosted link saving with AI summaries.'),
            ),
          ],
        ),
      ),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header(this.text, this.theme);

  final String text;
  final ThemeData theme;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
        child: Text(text, style: theme.textTheme.labelLarge?.copyWith(color: theme.colorScheme.primary)),
      );
}
