#!/usr/bin/env python3
"""Read-only catalog smoke test; creates and deletes one disposable Firebase guest."""
import getpass
import json
import os
import subprocess
import urllib.error
import urllib.parse
import urllib.request

PROJECT = os.getenv("GCP_PROJECT_ID", "smartcart-cs6030")
REGION = os.getenv("GCP_REGION", "us-central1")


def describe(*args, field):
    return subprocess.check_output(["gcloud", *args, f"--project={PROJECT}",
                                    f"--format=value({field})"], text=True).strip()


def request(url, *, method="GET", payload=None, token=None, headers=None):
    h = dict(headers or {})
    if payload is not None:
        h["Content-Type"] = "application/json"
    if token:
        h["Authorization"] = "Bearer " + token
    req = urllib.request.Request(url, method=method, headers=h,
                                 data=json.dumps(payload).encode() if payload is not None else None)
    try:
        response = urllib.request.urlopen(req, timeout=45)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        raw = response.read()
        try:
            body = json.loads(raw)
        except (ValueError, UnicodeError):
            body = {}
        return response.status, body, response.headers


def check(name, status, allowed, condition=True):
    if status not in allowed or not condition:
        raise SystemExit(f"FAIL {name}: HTTP {status}; expected {sorted(allowed)} and valid response")
    print(f"PASS {name}: HTTP {status}")


def main():
    host = describe("api-gateway", "gateways", "describe", "smartcart-gateway",
                    f"--location={REGION}", field="defaultHostname")
    direct = describe("run", "services", "describe", "smartcart-api",
                      f"--region={REGION}", field="status.url")
    if not host or not direct.startswith("https://"):
        raise SystemExit("Gateway and Cloud Run must be provisioned first")
    base = "https://" + host
    product = {"product": {"brand": "LG", "model": "OLED65C6PUA", "retailer": "walmart"}}
    compare = base + "/api/v1/compare"
    check("direct Cloud Run anonymous health denied", request(direct + "/api/v1/health")[0], {401, 403})
    check("Gateway comparison missing token denied", request(compare, method="POST", payload=product)[0], {401, 403})
    check("Gateway comparison invalid token denied", request(compare, method="POST", payload=product, token="invalid-token")[0], {401, 403})
    key = getpass.getpass("Firebase web API key (not printed): ").strip()
    if not key:
        raise SystemExit("Firebase web API key required")
    endpoint = "https://identitytoolkit.googleapis.com/v1/accounts:"
    suffix = "?" + urllib.parse.urlencode({"key": key})
    status, guest, _ = request(endpoint + "signUp" + suffix, method="POST", payload={"returnSecureToken": True})
    token = guest.get("idToken")
    check("Firebase anonymous sign-in", status, {200}, bool(token))
    try:
        status, body, _ = request(base + "/api/v1/health", token=token)
        check("authenticated Gateway health", status, {200}, body.get("catalog") == "UP")
        status, body, _ = request(compare, method="POST", payload=product, token=token)
        check("authenticated Gateway comparison", status, {200}, body.get("status") == "RESOLVED" and body.get("exactMatches", {}).get("total", 0) > 0)
        print("Exact offers:", body["exactMatches"]["total"], "Similar products:", body.get("similarProducts", {}).get("total"))
        origin = os.getenv("SMARTCART_TEST_ORIGIN")
        if origin:
            status, _, headers = request(compare, method="OPTIONS", headers={"Origin": origin,
                "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type"})
            check("allowed CORS preflight", status, {200, 204}, headers.get("Access-Control-Allow-Origin") == origin)
            status, _, headers = request(compare, method="POST", payload=product, token=token, headers={"Origin": origin})
            check("allowed browser comparison", status, {200}, headers.get("Access-Control-Allow-Origin") == origin)
        else:
            print("SKIP browser CORS test: set SMARTCART_TEST_ORIGIN to a configured origin")
    finally:
        try:
            status, _, _ = request(endpoint + "delete" + suffix, method="POST", payload={"idToken": token})
            print("Disposable guest cleanup:", "OK" if status == 200 else f"HTTP {status}; remove test guest in Firebase Console")
        except Exception:
            print("Guest cleanup failed; remove the test guest in Firebase Console")


if __name__ == "__main__":
    main()
