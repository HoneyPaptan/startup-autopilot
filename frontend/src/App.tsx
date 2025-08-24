import { useState, useEffect } from "react"
import { Button } from "./components/ui/button"
import { Input } from "./components/ui/input"
import { Textarea } from "./components/ui/textarea"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./components/ui/card"
// import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs"
import { Loading } from "./components/ui/loading"

interface AgentResult {
  agent_name: string
  status: string
  result: any
  error?: string
}

// interface AnalysisResponse {
//   startup_idea: string
//   agents_results: Record<string, AgentResult>
//   final_summary: any
//   status: string
// }

interface AnalysisSession {
  startup_idea: string
  description: string
  status: string
  current_agent: string | null
  current_step: string
  agents_results: Record<string, AgentResult>
  final_summary: any
  progress: number
  error?: string
}

interface AnalysisStartResponse {
  session_id: string
  message: string
}

interface SessionSummary {
  session_id: string
  startup_idea: string
  status: string
  progress: number
  created_at: string
  current_step: string
}

interface SessionsListResponse {
  sessions: SessionSummary[]
}

function App() {
  const [startupIdea, setStartupIdea] = useState("")
  const [description, setDescription] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [session, setSession] = useState<AnalysisSession | null>(null)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [existingSessions, setExistingSessions] = useState<SessionSummary[]>([])
  const [showExistingSessions, setShowExistingSessions] = useState(false)
  const [loadingSessionId, setLoadingSessionId] = useState<string | null>(null)

  const loadExistingSessions = async () => {
    try {
      const response = await fetch("http://localhost:8000/sessions")
      if (response.ok) {
        const data: SessionsListResponse = await response.json()
        setExistingSessions(data.sessions)
      }
    } catch (err) {
      console.error("Error loading sessions:", err)
    }
  }

  const connectToSession = async (targetSessionId: string) => {
    setLoadingSessionId(targetSessionId)
    setError(null)
    setSession(null)
    setSessionId(targetSessionId)
    setShowExistingSessions(false)
    
    try {
      const response = await fetch(`http://localhost:8000/sessions/${targetSessionId}`)
      if (response.ok) {
        const sessionData: AnalysisSession = await response.json()
        setSession(sessionData)
        setStartupIdea(sessionData.startup_idea)
        setDescription(sessionData.description)
      }
    } catch (err) {
      setError(`Error loading session: ${err instanceof Error ? err.message : 'Unknown error'}`)
    } finally {
      setLoadingSessionId(null)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    
    if (!startupIdea.trim()) {
      setError("Please enter a startup idea")
      return
    }

    setIsLoading(true)
    setError(null)
    setSession(null)
    setSessionId(null)

    try {
      // Start the analysis (durable via Inngest)
      const response = await fetch("http://localhost:8000/start-analysis-inngest", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          idea: startupIdea,
          description: description
        })
      })

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`)
      }

      const data: AnalysisStartResponse = await response.json()
      setSessionId(data.session_id)
      
      // The useEffect will start listening to the stream
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred")
      setIsLoading(false)
    }
  }

  // Listen to real-time updates
  useEffect(() => {
    if (!sessionId) return

    const eventSource = new EventSource(`http://localhost:8000/analysis-stream/${sessionId}`)
    
    eventSource.onmessage = (event) => {
      try {
        const data: AnalysisSession = JSON.parse(event.data)
        setSession(data)
        
        // Stop loading when complete or error
        if (data.status === "completed" || data.status === "error") {
          setIsLoading(false)
          eventSource.close()
        }
      } catch (err) {
        console.error("Error parsing SSE data:", err)
      }
    }

    eventSource.onerror = (err) => {
      console.error("SSE error:", err)
      setError("Connection lost. You can safely leave; we'll keep working in the background. Come back later.")
      setIsLoading(false)
      eventSource.close()
    }

    return () => {
      eventSource.close()
    }
  }, [sessionId])

  const renderProgressBar = (progress: number) => (
    <div className="w-full bg-gray-200 rounded-full h-2.5 mb-4">
      <div 
        className="bg-blue-600 h-2.5 rounded-full transition-all duration-500 ease-out"
        style={{ width: `${progress}%` }}
      />
    </div>
  )

  const renderMarketAnalysis = () => {
    const marketAgent = session?.agents_results["market_analysis"]
    if (!marketAgent) return null

    const isCompleted = marketAgent.status === 'completed'
    const hasError = marketAgent.status === 'error'

    return (
      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="text-xl flex items-center gap-2">
            📊 Market Analysis
            {isCompleted && <span className="text-green-600">✅</span>}
            {hasError && <span className="text-red-600">❌</span>}
          </CardTitle>
          <CardDescription>
            Comprehensive market research and competitive analysis
          </CardDescription>
        </CardHeader>
        <CardContent>
          {hasError ? (
            <div className="bg-red-50 border border-red-200 rounded-lg p-4">
              <p className="text-red-600 text-sm">
                <strong>Error:</strong> {marketAgent.error || 'Analysis failed'}
              </p>
              <p className="text-gray-600 text-xs mt-2">
                The market analysis couldn't be completed, but content generation continued.
              </p>
            </div>
          ) : isCompleted ? (
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-6">
              <div className="prose prose-sm max-w-none">
                {(() => {
                  // Robust client-side extraction fallback
                  const results: any = (marketAgent as any).results || (marketAgent as any).result;
                  const tryPaths = [
                    ["market_analysis", "result"],
                    ["market_analysis"],
                    ["summary"],
                    ["content"],
                    ["text"],
                  ];
                  for (const path of tryPaths) {
                    let cur: any = results;
                    for (const key of path) {
                      cur = cur?.[key];
                    }
                    if (typeof cur === "string" && cur.trim() && !cur.startsWith("Run(id=")) {
                      return (
                        <div className="whitespace-pre-wrap leading-relaxed text-gray-800">{cur}</div>
                      );
                    }
                  }
                  return (
                    <div className="text-gray-600">
                      <p>✅ Market analysis completed successfully.</p>
                      <details className="mt-2">
                        <summary className="cursor-pointer text-blue-600 hover:text-blue-800">View raw data</summary>
                        <pre className="mt-2 text-xs bg-gray-100 p-2 rounded overflow-auto">{JSON.stringify(marketAgent, null, 2)}</pre>
                      </details>
                    </div>
                  );
                })()}
              </div>
            </div>
          ) : (
            <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
              <p className="text-gray-600 text-sm">Waiting for market analysis...</p>
            </div>
          )}
        </CardContent>
      </Card>
    )
  }

  const renderMarketingContent = () => {
    const contentAgent = session?.agents_results["content_generation"]
    if (!contentAgent) return null

    const isCompleted = contentAgent.status === 'completed'
    const hasError = contentAgent.status === 'error'

    return (
      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="text-xl flex items-center gap-2">
            🎯 Marketing Content
            {isCompleted && <span className="text-green-600">✅</span>}
            {hasError && <span className="text-red-600">❌</span>}
          </CardTitle>
          <CardDescription>
            Ready-to-use social media posts and marketing content
          </CardDescription>
        </CardHeader>
        <CardContent>
          {hasError ? (
            <div className="bg-red-50 border border-red-200 rounded-lg p-4">
              <p className="text-red-600 text-sm">
                <strong>Error:</strong> {contentAgent.error || 'Content generation failed'}
              </p>
            </div>
          ) : isCompleted ? (
            <div className="bg-green-50 border border-green-200 rounded-lg p-6">
              <div className="prose prose-sm max-w-none">
                {(() => {
                  // Robust client-side extraction fallback
                  const results: any = (contentAgent as any).results || (contentAgent as any).result;
                  const tryPaths = [
                    ["marketing_content", "result"],
                    ["marketing_content"],
                    ["summary"],
                    ["content"],
                    ["text"],
                  ];
                  for (const path of tryPaths) {
                    let cur: any = results;
                    for (const key of path) {
                      cur = cur?.[key];
                    }
                    if (typeof cur === "string" && cur.trim() && !cur.startsWith("Run(id=")) {
                      return (
                        <div className="whitespace-pre-wrap leading-relaxed text-gray-800">{cur}</div>
                      );
                    }
                  }
                  return (
                    <div className="text-gray-600">
                      <p>✅ Marketing content generated successfully.</p>
                      <details className="mt-2">
                        <summary className="cursor-pointer text-blue-600 hover:text-blue-800">View raw data</summary>
                        <pre className="mt-2 text-xs bg-gray-100 p-2 rounded overflow-auto">{JSON.stringify(contentAgent, null, 2)}</pre>
                      </details>
                    </div>
                  );
                })()}
              </div>
            </div>
          ) : (
            <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
              <p className="text-gray-600 text-sm">Waiting for content generation...</p>
            </div>
          )}
        </CardContent>
      </Card>
    )
  }

  const renderNotionDocumentation = () => {
    if (!session?.agents_results?.notion_documentation) return null

    const notionAgent = session.agents_results.notion_documentation

    return (
      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            📝 Notion Documentation
            {notionAgent.status === 'completed' ? (
              <span className="text-green-600">✅</span>
            ) : notionAgent.status === 'error' ? (
              <span className="text-red-600">❌</span>
            ) : (
              <Loading size="sm" />
            )}
          </CardTitle>
          <CardDescription>
            Comprehensive business analysis page created in Notion
          </CardDescription>
        </CardHeader>
        <CardContent>
          {notionAgent.status === 'completed' ? (
            <div className="space-y-4">
              <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                <h4 className="font-medium text-green-800 mb-2">
                  📄 Business Analysis Documentation Complete!
                </h4>
                <p className="text-sm text-green-700 mb-3">
                  Your comprehensive startup analysis has been generated with market research, content strategy, and actionable recommendations.
                </p>
                {(() => {
                  // Try to extract content from various possible result structures
                  const results = notionAgent.results || notionAgent.result || {};
                  const notionPageData = results.notion_page || results.page || results;
                  const pageTitle = results.page_title || `${session.startup_idea} - Analysis Report`;
                  const message = results.message || notionAgent.summary || '';
                  const portiaUrl = results.portia_plan_url;
                  const fallbackContent = results.fallback_content;
                  
                  return (
                    <div className="space-y-3">
                      <div className="text-sm font-medium text-green-800">
                        📋 {pageTitle}
                      </div>
                      <div className="text-sm text-green-700 bg-white p-3 rounded border">
                        {message}
                      </div>
                      
                      {typeof notionPageData === 'string' && notionPageData.length === 36 && (
                        <div className="space-y-2">
                          <div className="text-xs text-green-600">
                            🔍 Page/Plan ID: <code className="bg-gray-100 px-1 rounded">{notionPageData}</code>
                          </div>
                          {portiaUrl && (
                            <div>
                              <a 
                                href={portiaUrl} 
                                target="_blank" 
                                rel="noopener noreferrer"
                                className="text-xs text-blue-600 hover:text-blue-800 underline"
                              >
                                🔗 View Execution Details in Portia Dashboard
                              </a>
                            </div>
                          )}
                        </div>
                      )}
                      
                      {typeof notionPageData === 'string' && (notionPageData.includes('notion.so') || notionPageData.includes('https://')) && (
                        <div>
                          <a 
                            href={notionPageData} 
                            target="_blank" 
                            rel="noopener noreferrer"
                            className="text-sm bg-blue-600 text-white px-3 py-2 rounded hover:bg-blue-700 inline-block"
                          >
                            📝 Open Notion Page
                          </a>
                        </div>
                      )}
                      
                      {fallbackContent && (
                        <details className="mt-3" open>
                          <summary className="cursor-pointer text-blue-600 hover:text-blue-800 text-sm font-medium">📄 Complete Business Analysis Report</summary>
                          <div className="mt-2 text-sm bg-blue-50 p-4 rounded border max-h-96 overflow-y-auto">
                            <pre className="whitespace-pre-wrap text-gray-800 leading-relaxed">{fallbackContent}</pre>
                          </div>
                        </details>
                      )}
                      
                      <details className="mt-3">
                        <summary className="cursor-pointer text-green-600 hover:text-green-800 text-xs">View technical details</summary>
                        <pre className="mt-2 text-xs bg-gray-50 p-2 rounded border overflow-auto max-h-40">{JSON.stringify(notionAgent, null, 2)}</pre>
                      </details>
                    </div>
                  );
                })()}
              </div>
            </div>
          ) : notionAgent.status === 'error' ? (
            <div className="bg-red-50 border border-red-200 rounded-lg p-4">
              <h4 className="font-medium text-red-800 mb-2">Error Creating Notion Page</h4>
              <p className="text-sm text-red-600">{notionAgent.error}</p>
            </div>
          ) : (
            <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
              <p className="text-gray-600 text-sm">Creating Notion documentation...</p>
            </div>
          )}
        </CardContent>
      </Card>
    )
  }

  const renderCurrentProgress = () => {
    if (!session || session.status === 'completed') return null

    const currentAgent = session.current_agent
    const currentStep = session.current_step

    return (
      <Card className="mb-6 border-blue-200 bg-blue-50">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Loading size="sm" />
            {currentAgent ? `${currentAgent} Agent Working...` : 'Initializing...'}
          </CardTitle>
          <CardDescription>
            {currentStep || 'Getting started...'}
          </CardDescription>
        </CardHeader>
      </Card>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4">
      <div className="max-w-6xl mx-auto">
        <div className="text-center mb-8">
          <h1 className="text-4xl font-bold text-gray-900 mb-2">
            Startup Auto-Pilot
          </h1>
          <p className="text-lg text-gray-600">
            Transform your startup idea into a comprehensive business analysis using AI
          </p>
        </div>

        {/* Input Form */}
        <Card className="mb-8">
          <CardHeader>
            <CardTitle>Enter Your Startup Idea</CardTitle>
            <CardDescription>
              Describe your startup concept and we'll analyze it across 4 key areas
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="idea" className="block text-sm font-medium text-gray-700 mb-2">
                  Startup Idea *
                </label>
                <Input
                  id="idea"
                  value={startupIdea}
                  onChange={(e) => setStartupIdea(e.target.value)}
                  placeholder="e.g., AI-powered sustainable skincare startup"
                  required
                />
              </div>
              
              <div>
                <label htmlFor="description" className="block text-sm font-medium text-gray-700 mb-2">
                  Additional Description (optional)
                </label>
                <Textarea
                  id="description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Provide more details about your startup idea..."
                  rows={3}
                />
              </div>

              <Button 
                type="submit" 
                disabled={isLoading || !startupIdea.trim()}
                className="w-full"
              >
                {isLoading ? (
                  <>
                    <Loading size="sm" className="mr-2" />
                    Analyzing Your Startup...
                  </>
                ) : (
                  "Generate Analysis"
                )}
              </Button>
            </form>

            {error && (
              <div className="mt-4 p-4 bg-red-50 border border-red-200 rounded-md">
                <p className="text-red-600 text-sm">{error}</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Existing Sessions Toggle */}
        <div className="flex justify-between items-center mb-4">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setShowExistingSessions(!showExistingSessions)
              if (!showExistingSessions) {
                loadExistingSessions()
              }
            }}
            className="text-sm"
          >
            {showExistingSessions ? 'Hide' : 'Show'} Previous Sessions
          </Button>
          {sessionId && (
            <div className="text-xs text-gray-500">
              Current Session: {sessionId.slice(0, 8)}...
            </div>
          )}
        </div>

        {/* Existing Sessions List */}
        {showExistingSessions && (
          <Card className="mb-8">
            <CardHeader>
              <CardTitle className="text-lg">Previous Sessions</CardTitle>
              <CardDescription>
                Click on any session to reconnect and view its results
              </CardDescription>
            </CardHeader>
            <CardContent>
              {existingSessions.length === 0 ? (
                <p className="text-gray-500 text-sm">No previous sessions found</p>
              ) : (
                <div className="space-y-2">
                  {existingSessions.map((sessionSummary) => (
                    <div
                      key={sessionSummary.session_id}
                      className={`border rounded-lg p-3 cursor-pointer hover:bg-gray-50 transition-colors ${
                        sessionId === sessionSummary.session_id ? 'border-blue-500 bg-blue-50' : 'border-gray-200'
                      }`}
                      onClick={() => connectToSession(sessionSummary.session_id)}
                    >
                      <div className="flex justify-between items-start">
                        <div className="flex-1">
                          <h4 className="font-medium text-sm truncate">{sessionSummary.startup_idea}</h4>
                          <p className="text-xs text-gray-500 mt-1">{sessionSummary.current_step}</p>
                          <div className="flex items-center gap-2 mt-2">
                            <span className={`text-xs px-2 py-1 rounded-full ${
                              sessionSummary.status === 'completed' ? 'bg-green-100 text-green-700' :
                              sessionSummary.status === 'running' ? 'bg-blue-100 text-blue-700' :
                              sessionSummary.status === 'error' ? 'bg-red-100 text-red-700' :
                              'bg-gray-100 text-gray-700'
                            }`}>
                              {sessionSummary.status}
                            </span>
                            <span className="text-xs text-gray-500">{sessionSummary.progress}%</span>
                          </div>
                        </div>
                        <div className="text-xs text-gray-400 ml-2">
                          {sessionSummary.created_at ? new Date(sessionSummary.created_at).toLocaleDateString() : ''}
                        </div>
                        {loadingSessionId === sessionSummary.session_id && (
                          <Loading />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Real-time Progress */}
        {session && (
          <div className="space-y-6">
            {/* Header with progress */}
            <Card>
              <CardHeader>
                <CardTitle>🚀 Startup Analysis in Progress</CardTitle>
                <CardDescription>
                  Analyzing: <strong>{session.startup_idea}</strong>
                </CardDescription>
              </CardHeader>
              <CardContent>
                {renderProgressBar(session.progress)}
                <p className="text-xs text-gray-500 mt-1">
                  Progress: {session.progress}%
                </p>
              </CardContent>
            </Card>

            {/* Current Progress Step */}
            {renderCurrentProgress()}

            {/* Step 1: Market Analysis Results */}
            {renderMarketAnalysis()}

            {/* Step 2: Marketing Content Results */}
            {renderMarketingContent()}

            {/* Step 3: Notion Documentation Results */}
            {renderNotionDocumentation()}

            {/* Analysis Complete Message */}
            {session.status === 'completed' && (
              <Card className="border-green-200 bg-green-50">
                <CardHeader>
                  <CardTitle className="text-xl flex items-center gap-2">
                    🎉 Analysis Complete!
                    <span className="text-green-600">✅</span>
                  </CardTitle>
                  <CardDescription>
                    Your startup analysis is ready. Review the detailed results above.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="text-sm text-green-700">
                    ✅ Both agents have finished processing your startup idea. 
                    You can now review the market insights and marketing content separately above.
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Error Display */}
            {session.error && (
              <Card className="border-red-200 bg-red-50">
                <CardHeader>
                  <CardTitle className="text-lg text-red-700">❌ Analysis Error</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-red-600 text-sm">{session.error}</p>
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default App
