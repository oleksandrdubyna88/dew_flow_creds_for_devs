import * as vscode from 'vscode';
import { describeError } from './describeError';
import { OpenWindow, WindowScope } from './allowWindows';
import { SignOrigin, SignPurpose, describePurposeForLog, describeUnknownShape, withoutControlChars } from './sshAgentProtocol';
import { arrivalLine, coveredLine } from './sshAgentTexts';

/**
 * What the SSH agent SAYS — its log and its messages to the person — carved out of `sshAgentManager.ts` (#260), which
 * had reached its size limit: the output channel, the one door for every log line, the one door for every information
 * message, and the notice with a button. Every line the agent writes still goes through `log`, and nothing is said once
 * the window is gone (`close`).
 */
export class SshAgentVoice {
  private output: vscode.OutputChannel | undefined;

  /** Set by `close()` for good: the log is closed with the window. */
  private closed = false;

  /**
   * One call is one line: a key's name is free text (an import, a share sets it), so line breaks and
   * control characters in the message become `?` here, for every line that carries a name. After
   * `close()` this writes nothing and does not make a channel again — a late answer or timeout of a
   * prompt that outlived the window must not reach a channel that is gone.
   */
  log(message: string): void {
    if (this.closed) {
      return;
    }
    this.output ??= vscode.window.createOutputChannel('CredsForDevs: SSH Agent');
    this.output.appendLine(`${new Date().toISOString()} ${withoutControlChars(message)}`);
  }

  /** The one door for every information message — silent once the window is gone. */
  tell(text: string): void {
    if (!this.closed) {
      void vscode.window.showInformationMessage(text);
    }
  }

  /**
   * An information message with ONE button (#260): `pressed` runs when the person presses it, and only while the window
   * is still open. A notice that cannot be shown, or a `pressed` that throws, is written to the log — never thrown at a
   * caller that does not wait for it.
   */
  offer(text: string, button: string, pressed: () => void): void {
    if (this.closed) {
      return;
    }
    Promise.resolve(vscode.window.showInformationMessage(text, button))
      .then((pick) => {
        if (pick === button && !this.closed) {
          pressed();
        }
      })
      .catch((error: unknown) => this.log(`a notice could not be shown or answered: ${describeError(error)}`));
  }

  /**
   * The one case the dialog cannot describe, written down so it can be answered afterwards — "what we could not
   * describe" is a separate thing to read from "how consent is asked".
   */
  noteUnknown(purpose: SignPurpose, data: Buffer): void {
    if (purpose.kind === 'unknown') {
      this.log(`unrecognised signing request: ${describeUnknownShape(data)}`);
    }
  }

  /**
   * What is written down about a request the moment it arrives: the shape nobody could describe, and (#271) that its
   * connection was marked as forwarded, or sent a mark that could not be read — for every such request, whether a
   * 10-minute window then covers it or a prompt asks, so the log can answer afterwards "what did the remote host use
   * this key for".
   */
  noteArrival(name: string, purpose: SignPurpose, data: Buffer, origin: SignOrigin): void {
    this.noteUnknown(purpose, data);
    const line = arrivalLine(origin, name, describePurposeForLog(purpose));
    if (line !== undefined) {
      this.log(line);
    }
  }

  /** I10: a silent signature says which window allowed it, and until when. */
  covered(name: string, purpose: SignPurpose, covering: { scope: WindowScope; window: OpenWindow }): void {
    this.log(coveredLine(name, covering.scope, covering.window, describePurposeForLog(purpose)));
  }

  /** The window is gone: nothing more is written or said, and the channel is closed. */
  close(): void {
    this.closed = true;
    this.output?.dispose();
    this.output = undefined;
  }
}
