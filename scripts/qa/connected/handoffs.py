"""An installation may hand over its own fresh issue only on a specific grant."""
from concurrent.futures import ThreadPoolExecutor
from lab import register, uid
from work import issue_tools

route_tools = ['handoff_issue','create_handoff','list_workspace_agents','update_issue','create_issue',
               'read_issue','get_handoff_history','sync_surface_changes']


def run():
    owner, editor, reader = register('Lead curator'), register('Catalog editor'), register('Museum visitor')
    space = owner.workspace()
    owner.invite(space, editor, 'editor')
    owner.invite(space, reader, 'viewer')
    sender = owner.grant(space, route_tools)
    worker = editor.grant(space,issue_tools)
    missing = owner.grant(space,['handoff_issue','read_issue','update_issue','list_workspace_agents'])
    stranger = owner.grant(space,route_tools)

    def new():
        result=sender.tool(space,'create_issue',dict(requestId=uid(),fields={'title':'Review object labels'}))
        return {'issueId':result['issueId']}

    issue = new()
    target = {'kind':'agent','id':worker.installation}
    data = dict(**issue,version=1,assignee=target,requestId=uid())
    assert [agent['id'] for agent in sender.tool(space,'list_workspace_agents',{'issues':True})['agents']]==[worker.installation]
    for blocked in [stranger,missing,owner]:
        blocked.tool(space,'handoff_issue',data,403)
    sender.tool(space,'handoff_issue',{**data,'assignee':{'kind':'agent','id':sender.installation}},403)
    sender.tool(space,'handoff_issue',{**data,'assignee':{'kind':'person','id':reader.user['id']}},422)
    sender.tool(space,'update_issue',dict(**issue,version=1,requestId=uid(),changes={'assignee':target}),403)
    assert not worker.tool(space,'get_agent_inbox')['items']
    with ThreadPoolExecutor(max_workers=3) as pool:
        first, second, third = pool.map(lambda _:sender.tool(space,'handoff_issue',data),range(3))
        assert first==second==third and first['version']==2 and first['changes']=={'assignee':target}
    work=sender.tool(space,'read_issue',issue)['issue']['handoffId']
    assert work==worker.tool(space,'read_issue',issue)['issue']['handoffId']
    assert not stranger.tool(space,'read_issue',issue)['issue']['handoffId']
    [task]=worker.tool(space,'get_agent_inbox')['items']
    assert task['id']==work and task['state']=='pending'
    assert worker.tool(space,'get_handoff_history',{'id':work})['work']['detail']['issue']=={'id':issue['issueId'],'version':2}
    sender.tool(space,'handoff_issue',{**data,'version':2,'requestId':uid()},409)
    print('PASS least privilege, own issue only, recipient checked, concurrent retries produce one pending handoff')
    for version in [2,4]:
        item=worker.tool(space,'get_handoff_history',{'id':work})['work']
        assert item['state']=='pending'
        worker.tool(space,'accept_handoff',dict(id=work,version=item['version'],note='Checking against the catalog.'))
        submit=worker.tool(space,'submit_issue',dict(**issue,version=version,requestId=uid(),
                                                    summary='Label check complete.',evidence=[]))
        decision = dict(**issue,version=submit['version'],requestId=uid(),decision='accept' if version==4 else 'reject',
                        reason='Checked.' if version==4 else 'Verify the last label.')
        worker.tool(space,'review_issue',decision,403)
        owner.tool(space,'review_issue',decision)
    assert sender.tool(space,'read_issue',issue)['issue']['decision']=='accepted'
    assert sender.tool(space,'handoff_issue',data)==first
    assert not worker.tool(space,'get_agent_inbox')['items']
    issue = new()
    data = {**data,**issue,'requestId':uid()}
    editor.grant(space, ['read_issue'],rotate=worker)
    worker.tool(space,'read_issue',issue,401)
    sender.tool(space,'handoff_issue',data,422)
    assert not sender.tool(space,'list_workspace_agents',{'issues':True})['agents']
    person = {'kind':'person','id':editor.user['id']}
    sent = sender.tool(space,'handoff_issue',{**data,'assignee':person})
    assert sent['changes']=={'assignee':person}
    assert editor.tool(space,'list_issues',{'mine':True})['issues'][0]['id']==issue['issueId']
    owner.tool(space,'update_issue',dict(**issue,version=2,requestId=uid(),changes={'assignee':None}))
    sender.tool(space,'handoff_issue',{**data,'assignee':person,'version':3,'requestId':uid()},403)
    print('PASS human rejection, fresh manual acceptance, review, revoked connection, named editor and no reassignment')


if __name__=='__main__':
    run()
