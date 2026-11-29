"""Launch the private dashboard only on loopback."""
import argparse
import os
from pathlib import Path
import subprocess
import sys

from dashboard.catalog import workspace

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--workspace",required=True)
    p.add_argument("--port",type=int,default=8501)
    args=p.parse_args()
    if not 1024<=args.port<=65535: p.error("Invalid port")
    try:
        root=workspace(args.workspace)
    except (ValueError,OSError):
        p.error("Provide an existing private workspace outside repository")
    env={**os.environ,"EXPRESSION_LAB_WORKSPACE":str(root)}
    command=[sys.executable,"-m","streamlit","run",str(Path(__file__).with_name("app.py")),
             "--server.address=127.0.0.1",f"--server.port={args.port}",
             "--server.headless=true","--browser.gatherUsageStats=false",
             "--server.enableCORS=true","--server.enableXsrfProtection=true",
             "--server.enableAgentApi=false","--server.fileWatcherType=none"]
    return subprocess.call(command,env=env,cwd=Path(__file__).resolve().parents[1])

if __name__=="__main__":
    raise SystemExit(main())
