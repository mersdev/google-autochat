import React, { useState, useRef, useEffect, useCallback } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';
import { RobotVisualizer } from './components/RobotVisualizer';
import { createBlob, decode, decodeAudioData } from './utils/audio';
import { SYSTEM_INSTRUCTION } from './constants';
import { AppState, TranscriptItem } from './types';

const API_KEY = process.env.API_KEY || '';

export default function App() {
  const [appState, setAppState] = useState<AppState>(AppState.IDLE);
  const [transcripts, setTranscripts] = useState<TranscriptItem[]>([]);
  const [volume, setVolume] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Refs
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const inputSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const outputNodeRef = useRef<GainNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const sessionPromiseRef = useRef<Promise<any> | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  // Cleanup function
  const stopSession = useCallback(() => {
    if (processorRef.current) {
        processorRef.current.disconnect();
        processorRef.current = null;
    }
    if (inputSourceRef.current) {
        inputSourceRef.current.disconnect();
        inputSourceRef.current = null;
    }
    if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
        streamRef.current = null;
    }
    if (audioContextRef.current) {
        audioContextRef.current.close();
        audioContextRef.current = null;
    }
    if (videoRef.current) {
        videoRef.current.srcObject = null;
    }
    
    // Stop all playing audio
    activeSourcesRef.current.forEach(source => {
        try { source.stop(); } catch(e) {}
    });
    activeSourcesRef.current.clear();

    setAppState(AppState.IDLE);
    nextStartTimeRef.current = 0;
  }, []);

  const startSession = async () => {
    setErrorMsg(null);
    setAppState(AppState.CONNECTING);
    setTranscripts([]);

    if (!API_KEY) {
        setErrorMsg("API Key not found in environment.");
        setAppState(AppState.ERROR);
        return;
    }

    try {
        const ai = new GoogleGenAI({ apiKey: API_KEY });
        
        // Setup Audio Contexts
        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
        const inputCtx = new AudioContextClass({ sampleRate: 16000 });
        const outputCtx = new AudioContextClass({ sampleRate: 24000 });
        
        audioContextRef.current = inputCtx; 
        outputNodeRef.current = outputCtx.createGain();
        outputNodeRef.current.connect(outputCtx.destination);

        // Get Camera and Microphone
        // Requesting video for the UI "Interview" feel
        const stream = await navigator.mediaDevices.getUserMedia({ 
            audio: true, 
            video: { 
                facingMode: "user",
                width: { ideal: 1280 },
                height: { ideal: 720 } 
            } 
        });
        streamRef.current = stream;

        // Attach to video element
        if (videoRef.current) {
            videoRef.current.srcObject = stream;
            videoRef.current.play().catch(e => console.error("Video play error:", e));
        }

        // Connect to Gemini Live
        const sessionPromise = ai.live.connect({
            model: 'gemini-2.5-flash-native-audio-preview-09-2025',
            config: {
                systemInstruction: SYSTEM_INSTRUCTION,
                responseModalities: [Modality.AUDIO],
                speechConfig: {
                    voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } }
                },
                inputAudioTranscription: {}, // Enable input transcription
                outputAudioTranscription: {}, // Enable output transcription
            },
            callbacks: {
                onopen: () => {
                    console.log("Gemini Live Connected");
                    setAppState(AppState.LISTENING);

                    // Setup Input Processing
                    const source = inputCtx.createMediaStreamSource(stream);
                    inputSourceRef.current = source;
                    
                    const processor = inputCtx.createScriptProcessor(4096, 1, 1);
                    processorRef.current = processor;

                    processor.onaudioprocess = (e) => {
                        const inputData = e.inputBuffer.getChannelData(0);
                        
                        // Calculate volume for visualizer
                        let sum = 0;
                        for(let i=0; i<inputData.length; i++) sum += inputData[i] * inputData[i];
                        const rms = Math.sqrt(sum / inputData.length);
                        if (rms > 0.01) setVolume(rms);

                        const pcmBlob = createBlob(inputData);
                        
                        sessionPromiseRef.current?.then(session => {
                            session.sendRealtimeInput({ media: pcmBlob });
                        });
                    };

                    source.connect(processor);
                    processor.connect(inputCtx.destination);
                },
                onmessage: async (message: LiveServerMessage) => {
                    if (message.serverContent?.outputTranscription) {
                        const text = message.serverContent.outputTranscription.text;
                        setTranscripts(prev => {
                            const last = prev[prev.length - 1];
                            if (last && last.source === 'bot' && !last.isFinal) {
                                return [...prev.slice(0, -1), { ...last, text: last.text + text }];
                            }
                            return [...prev, { source: 'bot', text, timestamp: Date.now(), isFinal: false }];
                        });
                        setAppState(AppState.SPEAKING);
                    }
                    
                    if (message.serverContent?.inputTranscription) {
                         const text = message.serverContent.inputTranscription.text;
                         setTranscripts(prev => {
                             const last = prev[prev.length - 1];
                             if (last && last.source === 'user' && !last.isFinal) {
                                 return [...prev.slice(0, -1), { ...last, text: last.text + text }];
                             }
                             return [...prev, { source: 'user', text, timestamp: Date.now(), isFinal: false }];
                         });
                    }

                    if (message.serverContent?.turnComplete) {
                        setTranscripts(prev => prev.map(t => ({ ...t, isFinal: true })));
                        setAppState(AppState.LISTENING);
                        setVolume(0); 
                    }

                    const audioData = message.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
                    if (audioData) {
                        nextStartTimeRef.current = Math.max(nextStartTimeRef.current, outputCtx.currentTime);

                        const audioBuffer = await decodeAudioData(
                            decode(audioData),
                            outputCtx
                        );

                        const source = outputCtx.createBufferSource();
                        source.buffer = audioBuffer;
                        source.connect(outputNodeRef.current!);
                        
                        source.addEventListener('ended', () => {
                            activeSourcesRef.current.delete(source);
                        });

                        source.start(nextStartTimeRef.current);
                        activeSourcesRef.current.add(source);
                        nextStartTimeRef.current += audioBuffer.duration;
                        
                        setVolume(0.4); 
                    }
                    
                    if (message.serverContent?.interrupted) {
                        activeSourcesRef.current.forEach(s => s.stop());
                        activeSourcesRef.current.clear();
                        nextStartTimeRef.current = 0;
                        setAppState(AppState.LISTENING);
                    }
                },
                onclose: () => {
                    console.log("Gemini Live Closed");
                    stopSession();
                },
                onerror: (e) => {
                    console.error("Gemini Live Error", e);
                    setErrorMsg("Connection Error");
                    setAppState(AppState.ERROR);
                    stopSession();
                }
            }
        });

        sessionPromiseRef.current = sessionPromise;

    } catch (err: any) {
        console.error(err);
        setErrorMsg(err.message || "Failed to start session");
        setAppState(AppState.ERROR);
    }
  };

  const handleToggle = () => {
    if (appState === AppState.IDLE || appState === AppState.ERROR) {
        startSession();
    } else {
        stopSession();
    }
  };

  // Get only the most recent pertinent interactions for the overlay
  const recentTranscripts = transcripts.slice(-2);

  return (
    <div className="relative h-[100dvh] w-full bg-slate-50 overflow-hidden font-sans">
        
        {/* Video Background */}
        <video 
            ref={videoRef}
            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-1000 ${appState === AppState.IDLE ? 'opacity-0' : 'opacity-100'}`}
            muted
            playsInline
            style={{ transform: 'scaleX(-1)' }} // Mirror effect
        />
        
        {/* Idle Background (when video is off) */}
        {appState === AppState.IDLE && (
            <div className="absolute inset-0 bg-slate-50 flex flex-col items-center justify-center">
                <div className="absolute inset-0 bg-[linear-gradient(rgba(0,0,0,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(0,0,0,0.05)_1px,transparent_1px)] bg-[size:50px_50px]" />
                <div className="w-64 h-64 bg-blue-500/10 rounded-full blur-3xl animate-pulse" />
            </div>
        )}

        {/* UI Overlay Gradient (Light Theme) */}
        <div className="absolute inset-0 pointer-events-none bg-gradient-to-b from-white/80 via-transparent to-white/90" />

        {/* Main Interface Layer */}
        <div className="relative z-10 h-full flex flex-col justify-between p-4 md:p-6">
            
            {/* Header / HUD Top */}
            <div className="flex justify-between items-start">
                <div className="flex flex-col gap-1 max-w-[65%]">
                    <div className="flex items-center gap-2">
                        <div className={`w-2 h-2 shrink-0 rounded-full ${appState === AppState.LISTENING || appState === AppState.SPEAKING ? 'bg-red-500 animate-pulse' : 'bg-slate-400'}`} />
                        <h1 className="font-display text-sm md:text-lg tracking-widest text-slate-800 font-bold truncate">GOOGLE AUTOCHAT</h1>
                    </div>
                    <span className="text-[10px] text-blue-600/80 font-mono tracking-wider truncate">SECURE CREDENTIAL TRANSFER</span>
                </div>
                
                {/* Robot HUD Element - Scaled for mobile/desktop */}
                <div className="transform scale-50 md:scale-75 origin-top-right -mt-2 -mr-2 md:mt-0 md:mr-0">
                    <RobotVisualizer state={appState} volume={volume} />
                </div>
            </div>

            {/* Conversation Overlay (Captions style) */}
            <div className="flex flex-col items-center justify-end w-full max-w-4xl mx-auto mb-4 md:mb-12 min-h-[150px] md:min-h-[200px] gap-3 md:gap-4">
                 {transcripts.length === 0 && appState === AppState.LISTENING && (
                    <div className="text-slate-500/50 animate-pulse font-light text-sm md:text-lg">Listening...</div>
                 )}
                 
                 {recentTranscripts.map((t, i) => (
                     <div 
                        key={i}
                        className={`
                            px-4 py-3 md:px-6 md:py-4 rounded-2xl backdrop-blur-md shadow-sm max-w-[85%] md:max-w-[70%] transition-all duration-500
                            ${t.source === 'user' 
                                ? 'bg-white/80 text-slate-700 text-sm md:text-base border-l-4 border-slate-300 self-end' 
                                : 'bg-blue-50/90 text-slate-900 text-base md:text-xl font-medium border-r-4 border-cyan-500 self-start shadow-md'
                            }
                        `}
                     >
                        <span className="text-[9px] md:text-[10px] uppercase opacity-60 block mb-1 font-display tracking-wider text-slate-500">
                            {t.source === 'user' ? 'YOU' : 'AUTOCHAT'}
                        </span>
                        {t.text}
                     </div>
                 ))}
            </div>

            {/* Controls */}
            <div className="flex justify-center items-end pb-2 md:pb-6">
                 {errorMsg && (
                    <div className="absolute bottom-24 bg-red-100 text-red-600 px-4 py-2 rounded-lg backdrop-blur-sm border border-red-200 shadow-lg text-sm max-w-[90%] text-center">
                        {errorMsg}
                    </div>
                )}
                
                <button
                    onClick={handleToggle}
                    className={`
                        rounded-full px-6 py-3 md:px-8 md:py-4 font-display font-bold tracking-widest text-xs md:text-sm transition-all duration-300 flex items-center gap-2 md:gap-3 border shadow-xl
                        ${appState === AppState.IDLE || appState === AppState.ERROR
                            ? 'bg-slate-900 border-slate-900 text-white hover:bg-slate-800 hover:scale-105' 
                            : 'bg-red-500 border-red-500 text-white hover:bg-red-600 hover:scale-105 shadow-red-500/20'
                        }
                    `}
                >
                    {appState === AppState.IDLE || appState === AppState.ERROR ? (
                        <>
                            <svg className="w-4 h-4 md:w-5 md:h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                            </svg>
                            START INTERVIEW
                        </>
                    ) : (
                        <>
                            <span className="w-2 h-2 md:w-3 md:h-3 bg-white rounded-sm animate-pulse" />
                            END SESSION
                        </>
                    )}
                </button>
            </div>
        </div>
    </div>
  );
}