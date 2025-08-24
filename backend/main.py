"""
Startup Auto-Pilot Backend
FastAPI application that uses Portia AI to generate startup materials
"""

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from typing import Dict, Any, Optional
import uvicorn
import os
import json
import asyncio
from portia import Portia, Config
from agents import StartupAgents
from inngest_app import setup_inngest, inngest_client
from dotenv import load_dotenv

# Load environment variables from .env file
load_dotenv()

# Initialize FastAPI app
app = FastAPI(
    title="Startup Auto-Pilot API",
    description="Generate comprehensive startup materials using AI agents",
    version="1.0.0"
)

# Configure CORS for frontend connection
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:5174"],  # Vite ports
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Set up Inngest integration
setup_inngest(app)

# Pydantic models for request/response
class StartupIdeaRequest(BaseModel):
    idea: str
    description: str = ""

class AgentResult(BaseModel):
    agent_name: str
    status: str
    result: Dict[str, Any]
    error: Optional[str] = None

class StartupAnalysisResponse(BaseModel):
    startup_idea: str
    agents_results: Dict[str, AgentResult]
    final_summary: Dict[str, Any]
    status: str

# Global Portia AI instance and agents
portia_ai = None
startup_agents = None

# Store analysis sessions for streaming
analysis_sessions = {}

@app.on_event("startup")
async def startup_event():
    """Initialize Portia AI on application startup"""
    global portia_ai, startup_agents
    try:
        # Initialize Portia AI with Gemini 2.0 Flash model configuration
        config = Config(
            llm_provider="google",
            models={
                "planning_agent": "gemini-2.0-flash-exp",
                "execution_agent": "gemini-2.0-flash-exp"
            }
        )
        portia_ai = Portia(config=config)
        startup_agents = StartupAgents(portia_ai)
        print("✅ Portia AI initialized successfully with Gemini 2.0 Flash")
        
        print("✅ FastAPI application started successfully")
        
    except Exception as e:
        print(f"❌ Error initializing Portia AI: {e}")
        raise

@app.get("/")
async def root():
    """Health check endpoint"""
    return {
        "message": "Startup Auto-Pilot API is running",
        "status": "healthy",
        "endpoints": {
            "analyze": "/analyze-startup",
            "health": "/health"
        }
    }

@app.get("/health")
async def health_check():
    """Detailed health check"""
    return {
        "status": "healthy",
        "portia_initialized": portia_ai is not None,
        "version": "1.0.0"
    }

class AnalysisStartRequest(BaseModel):
    idea: str
    description: str = ""

class AnalysisStartResponse(BaseModel):
    session_id: str
    message: str

class InngestStartResponse(BaseModel):
    session_id: str
    message: str

@app.post("/start-analysis", response_model=AnalysisStartResponse)
async def start_analysis(request: AnalysisStartRequest):
    """
    Start a new startup analysis session - non-blocking
    """
    global startup_agents
    
    if not startup_agents:
        raise HTTPException(status_code=500, detail="Startup agents not initialized")
    
    try:
        import uuid
        session_id = str(uuid.uuid4())
        
        # Initialize session state
        analysis_sessions[session_id] = {
            "startup_idea": request.idea,
            "description": request.description,
            "status": "started",
            "current_agent": None,
            "current_step": "Initializing analysis...",
            "agents_results": {},
            "final_summary": {},
            "progress": 0
        }
        
        # Start the analysis in the background
        asyncio.create_task(run_sequential_analysis(session_id, request.idea))
        
        return AnalysisStartResponse(
            session_id=session_id,
            message="Analysis started successfully"
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error starting analysis: {str(e)}")
@app.post("/start-analysis-inngest", response_model=InngestStartResponse)
async def start_analysis_inngest(request: AnalysisStartRequest):
    """
    Enqueue analysis via Inngest for durable background execution.
    """
    import uuid
    from datetime import datetime, timezone
    
    session_id = str(uuid.uuid4())
    analysis_sessions[session_id] = {
        "startup_idea": request.idea,
        "description": request.description,
        "status": "queued",
        "current_agent": None,
        "current_step": "Queued for background processing...",
        "agents_results": {},
        "final_summary": {},
        "progress": 0,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }

    # Send event to Inngest
    try:
        import inngest
        event = inngest.Event(
            name="analysis/requested",
            data={
                "session_id": session_id,
                "idea": request.idea,
                "description": request.description
            }
        )
        await inngest_client.send(event)
        return InngestStartResponse(
            session_id=session_id, 
            message="Analysis queued successfully via Inngest"
        )
    except Exception as e:
        # Fallback to direct analysis if Inngest fails
        analysis_sessions[session_id]["status"] = "started"
        analysis_sessions[session_id]["current_step"] = "Fallback to direct processing..."
        asyncio.create_task(run_sequential_analysis(session_id, request.idea))
        return InngestStartResponse(
            session_id=session_id, 
            message=f"Inngest unavailable, running directly. Error: {str(e)}"
        )

@app.get("/analysis-progress/{session_id}")
async def get_analysis_progress(session_id: str):
    """
    Get the current progress of an analysis session
    """
    if session_id not in analysis_sessions:
        raise HTTPException(status_code=404, detail="Session not found")
    
    return analysis_sessions[session_id]

@app.get("/sessions")
async def list_all_sessions():
    """
    Get a list of all analysis sessions with their basic info
    """
    sessions_summary = []
    for session_id, session_data in analysis_sessions.items():
        sessions_summary.append({
            "session_id": session_id,
            "startup_idea": session_data.get("startup_idea", ""),
            "status": session_data.get("status", "unknown"),
            "progress": session_data.get("progress", 0),
            "created_at": session_data.get("created_at", ""),
            "current_step": session_data.get("current_step", ""),
        })
    
    # Sort by creation time (newest first)
    sessions_summary.sort(key=lambda x: x.get("created_at", ""), reverse=True)
    return {"sessions": sessions_summary}

@app.get("/sessions/{session_id}")
async def get_session_details(session_id: str):
    """
    Get complete details of a specific session
    """
    if session_id not in analysis_sessions:
        raise HTTPException(status_code=404, detail="Session not found")
    
    return analysis_sessions[session_id]

@app.get("/analysis-stream/{session_id}")
async def analysis_stream(session_id: str):
    """
    Stream real-time progress updates for an analysis session using Server-Sent Events
    """
    if session_id not in analysis_sessions:
        raise HTTPException(status_code=404, detail="Session not found")
    
    async def event_generator():
        previous_state = {}
        
        while True:
            if session_id not in analysis_sessions:
                break
                
            current_state = analysis_sessions[session_id].copy()
            
            # Only send updates when state changes
            if current_state != previous_state:
                yield f"data: {json.dumps(current_state)}\n\n"
                previous_state = current_state.copy()
            
            # Stop streaming when analysis is complete
            if current_state.get("status") in ["completed", "error"]:
                break
                
            await asyncio.sleep(1)  # Check for updates every second
    
    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "*",
            "Access-Control-Allow-Methods": "*"
        }
    )

async def run_sequential_analysis(session_id: str, startup_idea: str):
    """
    Run agents sequentially and update session state
    """
    global startup_agents
    
    try:
        # Update session status
        analysis_sessions[session_id]["status"] = "running"
        analysis_sessions[session_id]["progress"] = 5
        
        # Run agents sequentially
        agent_results = await startup_agents.run_agents_sequential(startup_idea, session_id)
        
        # Update final results
        analysis_sessions[session_id]["agents_results"] = agent_results
        analysis_sessions[session_id]["progress"] = 100
        analysis_sessions[session_id]["status"] = "completed"
        analysis_sessions[session_id]["current_agent"] = None
        analysis_sessions[session_id]["current_step"] = "Analysis completed! 🎉"
        
    except Exception as e:
        analysis_sessions[session_id]["status"] = "error"
        analysis_sessions[session_id]["error"] = str(e)
        print(f"Error in sequential analysis: {e}")

@app.post("/analyze-startup", response_model=StartupAnalysisResponse)
async def analyze_startup(request: StartupIdeaRequest):
    """
    Legacy endpoint - now redirects to streaming approach
    """
    # Start analysis and wait for completion (for backward compatibility)
    start_response = await start_analysis(AnalysisStartRequest(
        idea=request.idea,
        description=request.description
    ))
    
    session_id = start_response.session_id
    
    # Wait for completion (with timeout)
    timeout = 300  # 5 minutes
    start_time = asyncio.get_event_loop().time()
    
    while True:
        if session_id not in analysis_sessions:
            raise HTTPException(status_code=404, detail="Session lost")
            
        session = analysis_sessions[session_id]
        
        if session["status"] == "completed":
            # Convert to legacy format
            agents_results = {}
            for agent_key, agent_data in session["agents_results"].items():
                agent_result_data = {
                    "agent_name": agent_data["agent"],
                    "status": agent_data["status"],
                    "result": agent_data.get("results", {})
                }
                if agent_data.get("error"):
                    agent_result_data["error"] = agent_data["error"]
                
                agents_results[agent_key] = AgentResult(**agent_result_data)
            
            return StartupAnalysisResponse(
                startup_idea=session["startup_idea"],
                agents_results=agents_results,
                final_summary=session["final_summary"],
                status="completed"
            )
        
        elif session["status"] == "error":
            raise HTTPException(status_code=500, detail=session.get("error", "Unknown error"))
        
        # Check timeout
        if asyncio.get_event_loop().time() - start_time > timeout:
            raise HTTPException(status_code=408, detail="Analysis timeout")
        
        await asyncio.sleep(2)

if __name__ == "__main__":
    uvicorn.run(
        "main:app", 
        host="0.0.0.0", 
        port=8000, 
        reload=True
    )
