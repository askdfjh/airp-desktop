export class SessionRequestLifecycle {
  private controller: AbortController | null = null;

  begin(): AbortController {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    return controller;
  }

  abort(): void {
    this.controller?.abort();
  }

  finish(controller: AbortController): boolean {
    if (this.controller !== controller) return false;
    this.controller = null;
    return true;
  }

  current(): AbortController | null {
    return this.controller;
  }
}
