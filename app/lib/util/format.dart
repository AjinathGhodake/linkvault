const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

String formatDate(DateTime t) => '${t.day} ${_months[t.month - 1]} ${t.year}';

String timeAgo(DateTime t, {DateTime? now}) {
  final d = (now ?? DateTime.now()).difference(t);
  if (d.inSeconds < 60) return 'just now';
  if (d.inMinutes < 60) return '${d.inMinutes}m ago';
  if (d.inHours < 24) return '${d.inHours}h ago';
  if (d.inDays < 7) return '${d.inDays}d ago';
  return formatDate(t);
}

/// Finds the first http(s) URL in shared text ("Check this out https://… via App").
String? findUrl(String text) {
  final match = RegExp(r'''https?://[^\s<>"']+''', caseSensitive: false).firstMatch(text);
  if (match == null) return null;
  return match.group(0)!.replaceAll(RegExp(r'[.,;:!?)\]]+$'), '');
}

/// True for text that is probably a web address the user typed or copied.
bool looksLikeUrl(String text) {
  final t = text.trim();
  if (t.isEmpty || t.contains(' ') || t.contains('\n')) return false;
  if (RegExp(r'^https?://', caseSensitive: false).hasMatch(t)) return true;
  return RegExp(r'^[\w-]+(\.[\w-]+)+(/\S*)?$').hasMatch(t);
}
