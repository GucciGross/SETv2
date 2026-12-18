-- Random material is not returned by the binding status endpoint.
ALTER TABLE slack_bindings ADD COLUMN salt uuid NOT NULL DEFAULT gen_random_uuid();
CREATE TABLE slack_subscriptions(
 binding uuid REFERENCES slack_bindings ON DELETE CASCADE,
 agent uuid REFERENCES workspace_agents ON DELETE CASCADE,
 token_id uuid REFERENCES mcp_tokens ON DELETE CASCADE,
 topics text[] NOT NULL,
 UNIQUE NULLS NOT DISTINCT(binding,agent)
);
ALTER TABLE slack_cards ADD COLUMN automatic boolean NOT NULL DEFAULT false;
CREATE FUNCTION deliver_agent_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid; author uuid; topic text; body jsonb; work uuid;
BEGIN
 IF TG_TABLE_NAME='agent_work' THEN
   target:=NEW.recipient;
   author:=CASE WHEN NEW.kind='approval' THEN NEW.creator ELSE NEW.agent END;
   topic:=NEW.kind; work:=NEW.id;
   body:=jsonb_build_object('kind','work','id',NEW.id);
 ELSE
   target:=NEW.sponsor; author:=NEW.agent; topic:=NEW.category;
   body:=jsonb_build_object('kind','summary','title','SET · '||topic,'body',NEW.summary,'fields','[]'::jsonb);
 END IF;
 INSERT INTO slack_cards(binding,agent,token_id,request_id,digest,data,work_id,automatic)
 SELECT b.id,s.agent,s.token_id,gen_random_uuid(),'automatic',body,work,true
 FROM slack_bindings b JOIN slack_subscriptions s ON s.binding=b.id
 WHERE b.space_id=NEW.space_id AND b.user_id=target AND b.channel LIKE 'D%'
 AND s.agent IS NOT DISTINCT FROM author AND topic=ANY(s.topics);
 RETURN NULL;
END $$;
CREATE TRIGGER deliver_new_work AFTER INSERT ON agent_work FOR EACH ROW EXECUTE FUNCTION deliver_agent_event();
CREATE TRIGGER deliver_new_alert AFTER INSERT ON agent_alerts FOR EACH ROW EXECUTE FUNCTION deliver_agent_event();
CREATE INDEX training_rules_space ON training_rules(space_id);
CREATE INDEX agent_work_agent ON agent_work(space_id,creator,updated_at DESC);
CREATE INDEX slack_cards_work ON slack_cards(work_id);
CREATE INDEX slack_nonces_time ON slack_nonces(created_at);
CREATE UNIQUE INDEX training_overdue_once ON agent_alerts(reference,summary) WHERE category='training';
