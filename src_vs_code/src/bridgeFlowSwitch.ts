/**
 * The switch of the Remote Bridge's new flow: the scoped open (a listener of the bridge's own, its scope, the note on the server), its
 * reconnects, and the restore of the bridges opened and not Closed, at activation and at every unlock.
 *
 * <p><b>On in every build that ships.</b> The restore needs every window to activate the extension, also one that shows only the Explorer, so
 * the manifest declares `onStartupFinished`. The manifest cannot sit behind a constant: `bridgeFlowSwitch.test.ts` holds both together.</p>
 *
 * <p>Off, *Open Remote Bridge* is the old road (`legacyBridgeOpen.ts`), which hands the server's login the whole broker. It stays in the code
 * as the way back while the new flow is young. A test reaches it through the host's `bridgeFlow`.</p>
 */
export const BRIDGE_FLOW_ENABLED: boolean = true;

/** The context key that carries the switch to the manifest: *Prepare Database Container* shows in the palette only when it is on. */
export const BRIDGE_FLOW_CONTEXT = 'credSshManager.bridgeFlow';
