import os

# Starlette's TestClient sends "Host: testserver"; allow it for the test run only.
os.environ.setdefault("HARNESS_ALLOWED_HOSTS", "testserver")
