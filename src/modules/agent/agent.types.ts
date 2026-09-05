export interface AgentMemoryUsed {
  id: string;
  content: string;
  origin: string;
  score: number;
}

export interface AgentDebugInfo {
  memoriesRetrieved: number;
  memoriesUsed: number;
  memories: AgentMemoryUsed[];
}

export interface AgentChatResult {
  response: string;
  memoriesUsed: AgentMemoryUsed[];
  debug?: AgentDebugInfo;
}
