export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

// Some Ark models interpret a trailing assistant message as a response prefix.
// Our assistant messages contain past story events, so always end with a task.
export function prepareChatMessages(messages: ChatMessage[]): ChatMessage[] {
  if (messages[messages.length - 1]?.role === 'user') return messages;
  return [...messages, { role: 'user', content: 'Complete the task in the system instructions. Use the requested language and output format. The preceding assistant message is story history, not a response prefix.' }];
}
