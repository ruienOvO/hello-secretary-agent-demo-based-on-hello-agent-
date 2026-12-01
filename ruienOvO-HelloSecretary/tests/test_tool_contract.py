from jsonschema import Draft202012Validator
import httpx
from hs.agent import action_list_schema, FunctionTool

def test_model_contract_separates_business_fields():
    check=Draft202012Validator(action_list_schema())
    assert check.is_valid([{"type":"add_reminder","title":"校音","date":"2027-01-05","time":"15:45"},
                           {"type":"delete_log","id":"abc"}])
    assert not check.is_valid([{"type":"add_reminder","title":"校音","date":"2027-01-05"}])
    assert not check.is_valid([{"type":"delete_log","id":"abc","minutes":30}])
    assert not check.is_valid([])
    assert not check.is_valid([{"type":"delete_log","id":"abc"}]*16)
    assert not check.is_valid([{"type":"update_task","id":"abc","status":"finished"}])
    assert not check.is_valid([{"type":"log_time","subject":"校音"}])
    assert check.is_valid([{"type":"log_time","subject":"校音","start_time":"09:00","end_time":"10:00"}])

def test_only_repeatable_reads_retry_transport_errors():
    for safe,expected_calls in [(True,2),(False,1)]:
        calls=[]
        def lookup():
            calls.append(1)
            if len(calls)==1:
                raise ExceptionGroup("transport",[httpx.ReadTimeout("read timeout")])
            return {"count":1}
        fn=FunctionTool(lookup,"",[],retry_read=safe)
        response=fn.run({})
        assert len(calls)==expected_calls
        assert response.status.value==("success" if safe else "error")

