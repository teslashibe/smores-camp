"""Call the plugin's embedded reader only with in-memory bytes. All sockets are disabled."""
import io
import json
import socket
import sys
import urllib.request

def blocked(*args, **kwargs):
    raise AssertionError("offline fixture does not allow network access")

socket.socket = blocked
socket.create_connection = blocked
socket.getaddrinfo = blocked
packet = json.load(sys.stdin)

class Response(io.BytesIO):
    status = 200
    headers = {"Content-Type": packet["mime"]}

class Fixture:
    def open(self, request, timeout):
        assert request.get_method() == "GET"
        assert request.full_url == "https://offline.invalid" + packet["path"]
        if packet["since"]:
            assert request.get_header("Last-event-id") == packet["since"]
        return Response(packet["body"].encode())

urllib.request.build_opener = lambda *args: Fixture()
sys.stdin = io.StringIO(json.dumps({
    "base":"https://offline.invalid",
    "token":"synthetic-only",
    "path":packet["path"],
    "stream":packet["mime"]=="text/event-stream",
    "since":packet["since"]
}))
exec(compile(packet["reader"], "rivet_cloud.READER", "exec"))
