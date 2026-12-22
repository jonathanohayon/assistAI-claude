-- MOCK seed for scripts/reception-stored-voice-db.sh (M5: the receptionist
-- serves its STORED voice behind RECEPTION_STORED_VOICE). Mock data only
-- (example.com, +1555…). Load into a THROWAWAY Postgres after
-- `node scripts/migrate.mjs`.
-- Declared states (provoked on purpose, each one a case of the design note §3):
--   …5a1 voice_config NULL (never written: a new account)            → no difference
--   …5a2 warm, IN SYNC with the columns                                → no difference
--   …5a3 dynamic, in sync otherwise (OpenAI)                           → style words + speed ×1.08
--   …5a4 calm, in sync otherwise (OpenAI)                              → style words + speed ×0.92
--   …5a5 professional, in sync otherwise (OpenAI, factor 1)            → style words only
--   …5a6 DRIFT: column voice marin, stored voiceId cedar (pre-#613 row) → the voice id
--   …5a7 UNREADABLE stored voice (v1 with an empty voiceId)            → the columns + one fallback event
--   …5a8 Grok (xai) fr, calm, in sync otherwise                        → style words only (no speed setting)
--   …5a9 Grok (xai) he, voice cedar, warm in sync                      → the language fallback, no difference
--   …5aa ENGINE DRIFT: column realtime_provider NULL, stored engine "openai" (explicit):
--        the DB test only (VOX_ENGINE_CHOICE × the product override), not in the snapshots
--   …5ab dynamic (as …5a3) + a CONNECTOR on its number WITHOUT its own voice (voice_config NULL,
--        plain mock secret, an IP-literal url: no DNS): the connector call follows the
--        account's voice, so the account's STORED voice with the switch on (VP, M5 Q1);
--        routed only with CLIENT_AGENT=all (the .sh sets it for every run)
--   …5ac Grok (xai) he, voice cedar, CALM, in sync otherwise → falls back to OpenAI for Hebrew:
--        OpenAI-served, so its opener is styled (VP 09/12); …5a8 (Grok fr calm) is
--        Grok-served: its opener stays neutral even with a styled row cached
-- agent_configs ids are FIXED (…2<n>): the payload names them (session.agent.id),
-- so the main and branch snapshots, each on a fresh database, compare byte for byte.
-- Every account is email-verified (the verified gate is another suite's subject).
insert into users (id,email,password_hash,display_name,subscription_plan,email_verified) values
 ('00000000-0000-4000-8000-0000000005a1','null@m5.example.com','x','Mock Null','premium',true),
 ('00000000-0000-4000-8000-0000000005a2','warm@m5.example.com','x','Mock Warm','premium',true),
 ('00000000-0000-4000-8000-0000000005a3','dynamic@m5.example.com','x','Mock Dynamic','premium',true),
 ('00000000-0000-4000-8000-0000000005a4','calm@m5.example.com','x','Mock Calm','premium',true),
 ('00000000-0000-4000-8000-0000000005a5','pro@m5.example.com','x','Mock Pro','premium',true),
 ('00000000-0000-4000-8000-0000000005a6','drift@m5.example.com','x','Mock Drift','premium',true),
 ('00000000-0000-4000-8000-0000000005a7','unreadable@m5.example.com','x','Mock Unreadable','premium',true),
 ('00000000-0000-4000-8000-0000000005a8','grokfr@m5.example.com','x','Mock Grok Fr','premium',true),
 ('00000000-0000-4000-8000-0000000005a9','grokhe@m5.example.com','x','Mock Grok He','premium',true),
 ('00000000-0000-4000-8000-0000000005aa','enginedrift@m5.example.com','x','Mock Engine Drift','premium',true),
 ('00000000-0000-4000-8000-0000000005ab','connector@m5.example.com','x','Mock Connector','premium',true),
 ('00000000-0000-4000-8000-0000000005ac','grokhecalm@m5.example.com','x','Mock Grok He Calm','premium',true);
insert into agent_configs (id,user_id,instructions,greeting_instructions,agent_name,voice,primary_language,realtime_provider) values
 ('00000000-0000-4000-8000-0000000025a1','00000000-0000-4000-8000-0000000005a1','Tu es Mia, réceptionniste mock.','Bonjour !','Mia','marin','fr',null),
 ('00000000-0000-4000-8000-0000000025a2','00000000-0000-4000-8000-0000000005a2','Tu es Mia, réceptionniste mock.','Bonjour !','Mia','marin','fr',null),
 ('00000000-0000-4000-8000-0000000025a3','00000000-0000-4000-8000-0000000005a3','Tu es Mia, réceptionniste mock.','Bonjour !','Mia','marin','fr',null),
 ('00000000-0000-4000-8000-0000000025a4','00000000-0000-4000-8000-0000000005a4','Tu es Mia, réceptionniste mock.','Bonjour !','Mia','marin','fr',null),
 ('00000000-0000-4000-8000-0000000025a5','00000000-0000-4000-8000-0000000005a5','Tu es Mia, réceptionniste mock.','Bonjour !','Mia','marin','fr',null),
 ('00000000-0000-4000-8000-0000000025a6','00000000-0000-4000-8000-0000000005a6','Tu es Mia, réceptionniste mock.','Bonjour !','Mia','marin','fr',null),
 ('00000000-0000-4000-8000-0000000025a7','00000000-0000-4000-8000-0000000005a7','Tu es Mia, réceptionniste mock.','Bonjour !','Mia','marin','fr',null),
 ('00000000-0000-4000-8000-0000000025a8','00000000-0000-4000-8000-0000000005a8','Tu es Mia, réceptionniste mock.','Bonjour !','Mia','marin','fr','xai'),
 ('00000000-0000-4000-8000-0000000025a9','00000000-0000-4000-8000-0000000005a9','את מיה, פקידת קבלה (mock).','שלום!','Mia','cedar','he','xai'),
 ('00000000-0000-4000-8000-0000000025aa','00000000-0000-4000-8000-0000000005aa','Tu es Mia, réceptionniste mock.','Bonjour !','Mia','marin','fr',null),
 ('00000000-0000-4000-8000-0000000025ab','00000000-0000-4000-8000-0000000005ab','Tu es Mia, réceptionniste mock.','Bonjour !','Mia','marin','fr',null),
 ('00000000-0000-4000-8000-0000000025ac','00000000-0000-4000-8000-0000000005ac','את מיה, פקידת קבלה (mock).','שלום!','Mia','cedar','he','xai');
-- The company sheet names each account as its display name does, so the pinned commit (which read
-- display_name) and the branch (the sheet, lib/business.ts companyName) serve the same business name.
update agent_configs c set business = jsonb_build_object('identity', jsonb_build_object('name', u.display_name, 'tagline', '', 'email', ''), 'centres', '[]'::jsonb, 'services', '[]'::jsonb)
  from users u where u.id = c.user_id and u.email like '%@m5.example.com';
-- The stored voice IN SYNC with the columns above (= fromInboundColumns of the row, what every writer stores).
update agent_configs set voice_config = '{"version":1,"voiceId":"marin","style":"warm","pace":"normal","patience":3,"bargeIn":true,"keyTerms":[],"pronunciations":[],"noiseReduction":8,"languageLock":false,"engine":"auto","advanced":{"speed":null,"model":"gpt-realtime-2","languageHint":"auto","voiceOverrides":{},"minInterruptionMs":500,"idleHangupSec":30,"maxDurationMin":30,"fillers":true,"speakingStyle":"","openaiTurnMode":"server_vad","openaiEagerness":"auto","openaiNoiseReduction":"off","openaiReasoning":"default","grokReasoning":"high"}}'::jsonb
 where user_id in ('00000000-0000-4000-8000-0000000005a2','00000000-0000-4000-8000-0000000005a3','00000000-0000-4000-8000-0000000005a4','00000000-0000-4000-8000-0000000005a5','00000000-0000-4000-8000-0000000005a6','00000000-0000-4000-8000-0000000005aa','00000000-0000-4000-8000-0000000005ab');
update agent_configs set voice_config = '{"version":1,"voiceId":"marin","style":"warm","pace":"normal","patience":3,"bargeIn":true,"keyTerms":[],"pronunciations":[],"noiseReduction":8,"languageLock":false,"engine":"xai","advanced":{"speed":null,"model":"gpt-realtime-2","languageHint":"auto","voiceOverrides":{},"minInterruptionMs":500,"idleHangupSec":30,"maxDurationMin":30,"fillers":true,"speakingStyle":"","openaiTurnMode":"server_vad","openaiEagerness":"auto","openaiNoiseReduction":"off","openaiReasoning":"default","grokReasoning":"high"}}'::jsonb
 where user_id = '00000000-0000-4000-8000-0000000005a8';
update agent_configs set voice_config = '{"version":1,"voiceId":"cedar","style":"warm","pace":"normal","patience":3,"bargeIn":true,"keyTerms":[],"pronunciations":[],"noiseReduction":8,"languageLock":false,"engine":"xai","advanced":{"speed":null,"model":"gpt-realtime-2","languageHint":"auto","voiceOverrides":{},"minInterruptionMs":500,"idleHangupSec":30,"maxDurationMin":30,"fillers":true,"speakingStyle":"","openaiTurnMode":"server_vad","openaiEagerness":"auto","openaiNoiseReduction":"off","openaiReasoning":"default","grokReasoning":"high"}}'::jsonb
 where user_id in ('00000000-0000-4000-8000-0000000005a9','00000000-0000-4000-8000-0000000005ac');
-- The provoked differences.
update agent_configs set voice_config = jsonb_set(voice_config, '{style}', '"dynamic"') where user_id in ('00000000-0000-4000-8000-0000000005a3','00000000-0000-4000-8000-0000000005ab');
update agent_configs set voice_config = jsonb_set(voice_config, '{style}', '"calm"') where user_id in ('00000000-0000-4000-8000-0000000005a4','00000000-0000-4000-8000-0000000005a8','00000000-0000-4000-8000-0000000005ac');
update agent_configs set voice_config = jsonb_set(voice_config, '{style}', '"professional"') where user_id = '00000000-0000-4000-8000-0000000005a5';
update agent_configs set voice_config = jsonb_set(voice_config, '{voiceId}', '"cedar"') where user_id = '00000000-0000-4000-8000-0000000005a6';
update agent_configs set voice_config = '{"version":1,"voiceId":""}'::jsonb where user_id = '00000000-0000-4000-8000-0000000005a7';
update agent_configs set voice_config = jsonb_set(voice_config, '{engine}', '"openai"') where user_id = '00000000-0000-4000-8000-0000000005aa';
insert into phone_numbers (user_id,phone_number) values
 ('00000000-0000-4000-8000-0000000005a1','+15550000511'),
 ('00000000-0000-4000-8000-0000000005a2','+15550000512'),
 ('00000000-0000-4000-8000-0000000005a3','+15550000513'),
 ('00000000-0000-4000-8000-0000000005a4','+15550000514'),
 ('00000000-0000-4000-8000-0000000005a5','+15550000515'),
 ('00000000-0000-4000-8000-0000000005a6','+15550000516'),
 ('00000000-0000-4000-8000-0000000005a7','+15550000517'),
 ('00000000-0000-4000-8000-0000000005a8','+15550000518'),
 ('00000000-0000-4000-8000-0000000005a9','+15550000519');
insert into phone_numbers (id,user_id,phone_number) values
 ('00000000-0000-4000-8000-0000000035ab','00000000-0000-4000-8000-0000000005ab','+15550000520');
insert into phone_numbers (user_id,phone_number) values
 ('00000000-0000-4000-8000-0000000005ac','+15550000521');
insert into connectors (id,user_id,name,url,mode,secret,phone_number_id,voice_config) values
 ('00000000-0000-4000-8000-0000000045ab','00000000-0000-4000-8000-0000000005ab','Mock bot','https://93.184.215.14/hook','voice','mock-connector-secret','00000000-0000-4000-8000-0000000035ab',null);
