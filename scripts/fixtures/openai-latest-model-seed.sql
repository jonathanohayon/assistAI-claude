-- MOCK seed for scripts/openai-latest-model-db.sh (OpenAI's default model =
-- the latest offered one). Mock data only (example.com, +1555…). Load into a
-- THROWAWAY Postgres after `node scripts/migrate.mjs`.
-- Declared states (provoked on purpose, each one a case of the rule):
--   …1a1 OpenAI, model column DEFAULT (not written: the column default), fr
--   …1a2 OpenAI, an EXPLICIT non-default model (gpt-realtime-mini), fr
--   …1a3 Grok (xai), column default, he  → the ENGINE × LANGUAGE fallback
--   …1a4 Grok (xai), column default, fr  → speaks, no fallback
--   …1a5 OpenAI, an EXPLICIT gpt-realtime-2.1, he
--   …1a6 OpenAI, model written as the EMPTY string, en
-- agent_configs ids are FIXED (…2a<n>): the payload names them (session.agent.id), so the
-- main and branch snapshots, each on a fresh database, compare byte for byte.
-- Every account is email-verified (the verified gate is another suite's subject).
insert into users (id,email,password_hash,display_name,subscription_plan,email_verified) values
 ('00000000-0000-4000-8000-0000000001a1','default@openai21.example.com','x','Mock Default','premium',true),
 ('00000000-0000-4000-8000-0000000001a2','explicit@openai21.example.com','x','Mock Explicit','premium',true),
 ('00000000-0000-4000-8000-0000000001a3','grokhe@openai21.example.com','x','Mock Grok He','premium',true),
 ('00000000-0000-4000-8000-0000000001a4','grokfr@openai21.example.com','x','Mock Grok Fr','premium',true),
 ('00000000-0000-4000-8000-0000000001a5','pinned@openai21.example.com','x','Mock Pinned','premium',true),
 ('00000000-0000-4000-8000-0000000001a6','empty@openai21.example.com','x','Mock Empty','premium',true);
insert into agent_configs (id,user_id,instructions,greeting_instructions,agent_name,voice,primary_language,realtime_provider) values
 ('00000000-0000-4000-8000-0000000002a1','00000000-0000-4000-8000-0000000001a1','Tu es Mia, réceptionniste mock.','Bonjour !','Mia','marin','fr',null),
 ('00000000-0000-4000-8000-0000000002a3','00000000-0000-4000-8000-0000000001a3','את מיה, פקידת קבלה (mock).','שלום!','Mia','marin','he','xai'),
 ('00000000-0000-4000-8000-0000000002a4','00000000-0000-4000-8000-0000000001a4','Tu es Mia, réceptionniste mock.','Bonjour !','Mia','marin','fr','xai');
insert into agent_configs (id,user_id,instructions,greeting_instructions,agent_name,voice,primary_language,realtime_provider,model) values
 ('00000000-0000-4000-8000-0000000002a2','00000000-0000-4000-8000-0000000001a2','Tu es Mia, réceptionniste mock.','Bonjour !','Mia','marin','fr',null,'gpt-realtime-mini'),
 ('00000000-0000-4000-8000-0000000002a5','00000000-0000-4000-8000-0000000001a5','את מיה, פקידת קבלה (mock).','שלום!','Mia','cedar','he',null,'gpt-realtime-2.1'),
 ('00000000-0000-4000-8000-0000000002a6','00000000-0000-4000-8000-0000000001a6','You are Mia, a mock receptionist.','Hello!','Mia','marin','en',null,'');
-- The company sheet names each account as its display name does, so the pinned commit (which read
-- display_name) and the branch (the sheet, lib/business.ts companyName) serve the same business name.
update agent_configs c set business = jsonb_build_object('identity', jsonb_build_object('name', u.display_name, 'tagline', '', 'email', ''), 'centres', '[]'::jsonb, 'services', '[]'::jsonb)
  from users u where u.id = c.user_id and u.email like '%@openai21.example.com';
insert into phone_numbers (user_id,phone_number) values
 ('00000000-0000-4000-8000-0000000001a1','+15550000101'),
 ('00000000-0000-4000-8000-0000000001a3','+15550000103');
-- Sales (campaign + outbound test) on the default account: the env model, never the account's.
insert into outbound_agents (id,user_id,name,agent_name,voice,language,instructions,greeting,knowledge,knowledge_sources,personality,noise_reduction_level) values
 ('00000000-0000-4000-8000-0000000001c1','00000000-0000-4000-8000-0000000001a1','Vente Mock','Léa','sage','fr','Propose un rendez-vous.','Bonjour {{name}}.','Offre mock.','[]'::jsonb,'{}'::jsonb,6),
 ('00000000-0000-4000-8000-0000000001c2','00000000-0000-4000-8000-0000000001a3','Vente Mock He','Noa','sage','he','Mock.','שלום {{name}}.','Mock.','[]'::jsonb,'{}'::jsonb,6);
insert into campaigns (id,user_id,name,agent_id,goal_preset,objective,success_criteria,status) values
 ('00000000-0000-4000-8000-0000000001d1','00000000-0000-4000-8000-0000000001a1','Camp Mock','00000000-0000-4000-8000-0000000001c1','appointment','Prendre un rendez-vous.','Un rendez-vous fixé.','running');
insert into campaign_contacts (id,campaign_id,user_id,phone_number,contact_name,vars) values
 ('00000000-0000-4000-8000-0000000001e1','00000000-0000-4000-8000-0000000001d1','00000000-0000-4000-8000-0000000001a1','+15550000901','Dana','{}'::jsonb);
