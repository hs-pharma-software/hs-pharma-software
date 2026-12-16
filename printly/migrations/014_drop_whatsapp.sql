-- The WhatsApp inbox (013) was replaced by the WhatsApp Web panel in the Windows app; its tables were never used.
DROP TABLE IF EXISTS wa_messages, wa_conversations, wa_accounts;
