// Screen registry: every routable screen, keyed by id.
import type { ScreenId } from '../types.js';
import type { Screen } from './screen.js';
import { menuScreen } from './menu.js';
import { callerLogScreen, loginInfoScreen } from './infoscreens.js';
import {
  boardIndexScreen,
  boardListScreen,
  composePostScreen,
  composeReplyScreen,
  threadViewScreen,
} from '../boards/screens.js';

import { chatScreen } from '../chat/chatScreen.js';
import { doorScreen } from '../door/screen.js';
import { fileCeremonyScreen, fileListScreen } from '../files/screens.js';

export const SCREENS: Record<ScreenId, Screen> = {
  menu: menuScreen,
  'login-info': loginInfoScreen,
  'caller-log': callerLogScreen,
  'board-list': boardListScreen,
  'board-index': boardIndexScreen,
  'thread-view': threadViewScreen,
  'compose-post': composePostScreen,
  'compose-reply': composeReplyScreen,
  chat: chatScreen,
  door: doorScreen,
  files: fileListScreen,
  'file-ceremony': fileCeremonyScreen,
};

export function getScreen(id: ScreenId): Screen {
  return SCREENS[id];
}
