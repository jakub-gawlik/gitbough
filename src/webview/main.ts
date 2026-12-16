/**
 * Webview entry point. Components register themselves on import.
 */
import { installContextMenuBridge } from './lib/contextMenu.ts';
import './components/app.ts';

installContextMenuBridge();
