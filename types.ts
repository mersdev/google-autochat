export enum AppState {
    IDLE = 'IDLE',
    CONNECTING = 'CONNECTING',
    LISTENING = 'LISTENING', // User is speaking
    THINKING = 'THINKING',   // Processing
    SPEAKING = 'SPEAKING',   // Robot is speaking
    ERROR = 'ERROR'
  }
  
  export interface TranscriptItem {
    source: 'user' | 'bot';
    text: string;
    timestamp: number;
    isFinal: boolean;
  }
  
  export interface AudioVisualizerData {
    volume: number;
  }