import { defineBackground } from 'wxt/utils/define-background';
import '../../dist/chrome/background.bundle.js';

export default defineBackground(() => {
  // Background listeners and AI Apply runner initialize from the compiled worker bundle.
});
