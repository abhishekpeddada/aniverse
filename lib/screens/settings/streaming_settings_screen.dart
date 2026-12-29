import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../providers/anime_provider.dart';
import '../../services/stream_settings.dart';

/// Chooses the streaming site's address and the picture quality.
class StreamingSettingsScreen extends ConsumerStatefulWidget {
  const StreamingSettingsScreen({super.key});

  @override
  ConsumerState<StreamingSettingsScreen> createState() =>
      _StreamingSettingsScreenState();
}

class _StreamingSettingsScreenState
    extends ConsumerState<StreamingSettingsScreen> {
  /// Dropdown entry that asks for an address instead of being one.
  static const _custom = 'custom';

  StreamSettings? _settings;
  List<String> _presets = ProviderAddresses.builtIn;
  String? _working;
  bool _testing = false;
  ({bool ok, String text})? _result;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    await _reload();
    await ProviderAddresses.refresh();
    await _reload();
  }

  Future<void> _reload() async {
    final settings = await StreamSettings.load();
    final presets = await ProviderAddresses.presets();
    final working = await ProviderAddresses.working();
    if (!mounted) return;
    setState(() {
      _settings = settings;
      _presets = presets;
      _working = working;
    });
  }

  Future<void> _save(StreamSettings settings) async {
    final providerChanged = settings.provider != _settings?.provider;
    setState(() {
      _settings = settings;
      if (providerChanged) _result = null;
    });
    await settings.save();
    // Look episodes up again on the new address.
    if (providerChanged) ref.invalidate(episodeSourcesWithTypeProvider);
  }

  Future<void> _chooseProvider(String? value) async {
    if (value == null) return;
    if (value != _custom) return _save(_settings!.copyWith(provider: value));

    final address = await showDialog<String>(
      context: context,
      builder: (_) => const _AddressDialog(),
    );
    if (address != null) await _save(_settings!.copyWith(provider: address));
  }

  Future<void> _test() async {
    setState(() {
      _testing = true;
      _result = null;
    });
    final api = ref.read(animeApiServiceProvider);
    final chosen = _settings!.provider;
    final addresses = chosen == StreamSettings.automatic
        ? await ProviderAddresses.candidates()
        : [chosen];

    ({bool ok, String text})? result;
    for (final address in addresses) {
      final watch = Stopwatch()..start();
      try {
        final end = await api.testProvider(address);
        final seconds = (watch.elapsedMilliseconds / 1000).toStringAsFixed(1);
        result = (
          ok: true,
          text: '${_host(end)} works, answered in $seconds s'
              '${end == address ? '' : ' (moved from ${_host(address)})'}',
        );
        break;
      } catch (e) {
        result = (ok: false, text: '${_host(address)} doesn\'t work: $e');
      }
    }
    if (!mounted) return;
    setState(() {
      _testing = false;
      _result = result;
    });
  }

  static String _host(String address) => Uri.parse(address).host;

  @override
  Widget build(BuildContext context) {
    final settings = _settings;
    return Scaffold(
      appBar: AppBar(title: const Text('Streaming')),
      body: settings == null
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                _dropdown<String>(
                  label: 'Provider',
                  help: settings.provider == StreamSettings.automatic
                      ? 'Uses the first address that works'
                          '${_working == null ? '' : ', now ${_host(_working!)}'}'
                      : 'Only this address is used',
                  value: settings.provider,
                  items: {
                    StreamSettings.automatic: 'Automatic (recommended)',
                    for (final a in {
                      ..._presets,
                      if (settings.provider != StreamSettings.automatic)
                        settings.provider,
                    })
                      a: _host(a),
                    _custom: 'Custom address…',
                  },
                  onChanged: _chooseProvider,
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    OutlinedButton(
                      onPressed: _testing ? null : _test,
                      child: Text(_testing ? 'Testing…' : 'Test connection'),
                    ),
                    const SizedBox(width: 12),
                    if (_result != null)
                      Expanded(
                        child: Text(
                          _result!.text,
                          style: TextStyle(
                            color: _result!.ok
                                ? Colors.greenAccent
                                : Theme.of(context).colorScheme.error,
                          ),
                        ),
                      ),
                  ],
                ),
                const Divider(height: 40),
                _dropdown<int>(
                  label: 'Streaming quality',
                  help: 'Lower qualities start sooner and buffer less',
                  value: settings.streamHeight,
                  items: _heights,
                  onChanged: (v) => _save(settings.copyWith(streamHeight: v)),
                ),
                const SizedBox(height: 24),
                _dropdown<int>(
                  label: 'Download quality',
                  help: '720p files are about 40% smaller than 1080p',
                  value: settings.downloadHeight,
                  items: _heights,
                  onChanged: (v) => _save(settings.copyWith(downloadHeight: v)),
                ),
              ],
            ),
    );
  }

  static final _heights = {
    for (final h in StreamSettings.heights) h: StreamSettings.heightLabel(h),
  };

  Widget _dropdown<T>({
    required String label,
    required String help,
    required T value,
    required Map<T, String> items,
    required ValueChanged<T?> onChanged,
  }) {
    return InputDecorator(
      decoration: InputDecoration(
        labelText: label,
        helperText: help,
        helperMaxLines: 2,
        border: const OutlineInputBorder(),
        contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<T>(
          value: value,
          isExpanded: true,
          items: [
            for (final item in items.entries)
              DropdownMenuItem(
                value: item.key,
                child: Text(item.value, overflow: TextOverflow.ellipsis),
              ),
          ],
          onChanged: onChanged,
        ),
      ),
    );
  }
}

class _AddressDialog extends StatefulWidget {
  const _AddressDialog();

  @override
  State<_AddressDialog> createState() => _AddressDialogState();
}

class _AddressDialogState extends State<_AddressDialog> {
  final _controller = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _submit() {
    final address = ProviderAddresses.normalize(_controller.text);
    if (address == null) {
      setState(() => _error = 'Enter an address like hianime.fm');
    } else {
      Navigator.pop(context, address);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Custom address'),
      content: TextField(
        controller: _controller,
        autofocus: true,
        autocorrect: false,
        keyboardType: TextInputType.url,
        decoration: InputDecoration(
          hintText: 'hianime.fm',
          helperText: 'Must be the same site at a new address',
          errorText: _error,
        ),
        onSubmitted: (_) => _submit(),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        TextButton(onPressed: _submit, child: const Text('Use')),
      ],
    );
  }
}
