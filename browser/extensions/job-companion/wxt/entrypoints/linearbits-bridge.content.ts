import { defineContentScript } from 'wxt/utils/define-content-script';
import '../../linearbits-bridge.js';

export default defineContentScript({
  matches: [
    'https://linearbits.com/*',
    'https://www.linearbits.com/*',
    'https://learn-dev.linearbits.com/*',
    'http://localhost/*',
    'http://127.0.0.1/*',
  ],
  runAt: 'document_start',
  main() {
    // Bridge initializes cleanly at document_start from linearbits-bridge.js.
  },
});
