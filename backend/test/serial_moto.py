"""
Starts moto's DynamoDB emulator with ONE request at a time (threaded=False).

Why: moto's default server is multi-threaded and does not apply concurrent conditional
writes atomically, so it can let two "exactly one" claims both succeed. Real DynamoDB
never does. Serialising requests gives the tests a valid ordering of concurrent requests,
so they check our conditions and transactions, not moto's thread safety.
Real-concurrency behaviour is demonstrated against real DynamoDB by the in-app proof.

Usage: python test/serial_moto.py 5005
"""
import sys

from moto.moto_server.werkzeug_app import DomainDispatcherApplication, create_backend_app
from werkzeug.serving import run_simple

port = int(sys.argv[1]) if len(sys.argv) > 1 else 5005
run_simple("127.0.0.1", port, DomainDispatcherApplication(create_backend_app), threaded=False, use_reloader=False)
