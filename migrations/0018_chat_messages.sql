-- Sophia's memory: the newest 20 messages per chat and topic. Not in Download all data.
CREATE TABLE chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_email TEXT NOT NULL,
  chat_key TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX chat_messages_chat ON chat_messages (user_email, chat_key, id);
