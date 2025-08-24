"""
Inngest integration for startup analysis background jobs
"""
import logging
from datetime import datetime, timezone, timedelta
import inngest
import inngest.fast_api

# Initialize Inngest client
import os

inngest_client = inngest.Inngest(
    app_id="startup_auto_pilot",
    logger=logging.getLogger("uvicorn"),
    # For development, we can use a default signing key
    # In production, you should set INNGEST_SIGNING_KEY environment variable
    signing_key=os.getenv("INNGEST_SIGNING_KEY", "signkey-test-12345678901234567890123456789012"),
    is_production=False,  # Set to True in production
)


@inngest_client.create_function(
    fn_id="analysis_requested",
    trigger=inngest.TriggerEvent(event="analysis/requested"),
)
async def analysis_requested(ctx: inngest.Context, step) -> str:
    """
    Background function to handle startup analysis requests
    """
    ctx.logger.info(f"Starting analysis for session: {ctx.event.data}")
    
    session_id = ctx.event.data.get("session_id")
    idea = ctx.event.data.get("idea")
    
    if not session_id or not idea:
        ctx.logger.error("Missing session_id or idea in event data")
        return "error: missing required data"

    # Lazy import to avoid circular imports
    from main import analysis_sessions, run_sequential_analysis

    # Ensure session exists
    if session_id not in analysis_sessions:
        analysis_sessions[session_id] = {
            "startup_idea": idea,
            "description": "",
            "status": "started",
            "current_agent": None,
            "current_step": "Initializing analysis...",
            "agents_results": {},
            "final_summary": {},
            "progress": 0,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }

    try:
        # Run the analysis
        await run_sequential_analysis(session_id, idea)
        ctx.logger.info(f"Analysis completed for session: {session_id}")
        return f"completed: {session_id}"
    except Exception as e:
        ctx.logger.error(f"Analysis failed for session {session_id}: {e}")
        # Update session with error
        if session_id in analysis_sessions:
            analysis_sessions[session_id]["status"] = "error"
            analysis_sessions[session_id]["error"] = str(e)
        return f"error: {str(e)}"


@inngest_client.create_function(
    fn_id="cleanup_old_sessions",
    trigger=inngest.TriggerCron(cron="0 */6 * * *"),  # Every 6 hours
)
async def cleanup_old_sessions(ctx: inngest.Context, step) -> str:
    """
    Scheduled function to clean up old analysis sessions
    """
    ctx.logger.info("Starting cleanup of old sessions")
    
    from main import analysis_sessions
    
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(hours=12)
    to_delete = []
    
    for sid, sess in list(analysis_sessions.items()):
        ts = sess.get("created_at")
        try:
            if ts and datetime.fromisoformat(ts) < cutoff:
                to_delete.append(sid)
        except Exception:
            to_delete.append(sid)
    
    for sid in to_delete:
        analysis_sessions.pop(sid, None)
    
    ctx.logger.info(f"Cleaned up {len(to_delete)} old sessions")
    return f"cleaned up {len(to_delete)} sessions"


# List of all Inngest functions
inngest_functions = [analysis_requested, cleanup_old_sessions]


def setup_inngest(app):
    """
    Set up Inngest with the FastAPI app
    """
    # Serve Inngest functions - this will create the /api/inngest endpoint automatically
    inngest.fast_api.serve(
        app, 
        inngest_client, 
        inngest_functions
    )


