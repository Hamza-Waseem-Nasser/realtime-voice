import { useEffect, useRef, useState, useCallback } from "react";
import * as THREE from 'three';

export default function SpeechVisualizer({ 
  isSessionActive = true, 
  microphoneStream, 
  audioElement,
  isUserSpeaking = false,
  isAISpeaking = false 
}) {
  const containerRef = useRef(null);
  const sceneRef = useRef(null);
  const rendererRef = useRef(null);
  const cameraRef = useRef(null);
  const sphereRef = useRef(null);
  const frameRef = useRef(0);
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const dataArrayRef = useRef(null);
  const originalPositionsRef = useRef(null);
  const targetScaleRef = useRef(1);
  const currentScaleRef = useRef(1);
  const noiseRef = useRef([]);
  
  const [currentState, setCurrentState] = useState('idle');

  // Initialize Three.js scene
  useEffect(() => {
    if (!containerRef.current || !isSessionActive) return;

    // Scene setup
    const scene = new THREE.Scene();
    sceneRef.current = scene;

    // Camera setup
    const camera = new THREE.PerspectiveCamera(
      75,
      1, // Square aspect ratio
      0.1,
      1000
    );
    camera.position.z = 2.5;
    cameraRef.current = camera;

    // Renderer setup
    const renderer = new THREE.WebGLRenderer({ 
      antialias: true, 
      alpha: true 
    });
    renderer.setSize(280, 280);
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setClearColor(0x000000, 0);
    containerRef.current.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // Create sphere geometry with more detail for smooth morphing
    const geometry = new THREE.IcosahedronGeometry(1, 5);
    
    // Store original positions for morphing
    const positions = geometry.attributes.position.array;
    originalPositionsRef.current = new Float32Array(positions);
    
    // Initialize noise values for each vertex
    noiseRef.current = Array(positions.length / 3).fill(0).map(() => ({
      x: Math.random() * 2 - 1,
      y: Math.random() * 2 - 1,
      z: Math.random() * 2 - 1,
      speed: 0.5 + Math.random() * 1.5
    }));

    // Create gradient material with custom shaders
    const material = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        color1: { value: new THREE.Color(0x6366f1) }, // Indigo
        color2: { value: new THREE.Color(0x8b5cf6) }, // Purple
        color3: { value: new THREE.Color(0x3b82f6) }, // Blue
        intensity: { value: 0.5 }
      },
      vertexShader: `
        varying vec3 vPosition;
        varying vec3 vNormal;
        void main() {
          vPosition = position;
          vNormal = normal;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 color1;
        uniform vec3 color2;
        uniform vec3 color3;
        uniform float time;
        uniform float intensity;
        varying vec3 vPosition;
        varying vec3 vNormal;
        
        void main() {
          vec3 viewDirection = normalize(cameraPosition - vPosition);
          float fresnel = 1.0 - dot(viewDirection, vNormal);
          fresnel = pow(fresnel, 2.0);
          
          float gradientFactor = (vPosition.y + 1.0) * 0.5;
          vec3 color = mix(color1, color2, gradientFactor);
          color = mix(color, color3, sin(time * 2.0) * 0.5 + 0.5);
          
          float alpha = 0.3 + fresnel * 0.7 * intensity;
          gl_FragColor = vec4(color, alpha);
        }
      `,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false
    });

    const sphere = new THREE.Mesh(geometry, material);
    scene.add(sphere);
    sphereRef.current = sphere;

    // Add ambient light
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
    scene.add(ambientLight);

    // Add point lights for better 3D effect
    const light1 = new THREE.PointLight(0x6366f1, 1, 10);
    light1.position.set(2, 2, 2);
    scene.add(light1);

    const light2 = new THREE.PointLight(0x8b5cf6, 1, 10);
    light2.position.set(-2, -2, 2);
    scene.add(light2);

    return () => {
      if (containerRef.current && renderer.domElement) {
        containerRef.current.removeChild(renderer.domElement);
      }
      renderer.dispose();
    };
  }, [isSessionActive]);

  // Audio analysis setup
  useEffect(() => {
    if (!isSessionActive) return;

    const setupAudioAnalysis = async () => {
      try {
        audioContextRef.current = new (window.AudioContext || window.webkitAudioContext)();
        
        let stream = null;
        
        // Always try to analyze both microphone and AI audio
        if (microphoneStream) {
          // Create analyser for microphone stream
          const micSource = audioContextRef.current.createMediaStreamSource(microphoneStream);
          const analyser = audioContextRef.current.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.85;
          micSource.connect(analyser);
          analyserRef.current = analyser;
          dataArrayRef.current = new Uint8Array(analyser.frequencyBinCount);
        }
        
        // Also try to capture audio from the AI audio element
        if (audioElement && audioElement.captureStream) {
          try {
            const aiStream = audioElement.captureStream();
            if (aiStream && aiStream.getAudioTracks().length > 0) {
              // Create a separate analyser for AI audio - we'll check both
              const aiSource = audioContextRef.current.createMediaStreamSource(aiStream);
              const aiAnalyser = audioContextRef.current.createAnalyser();
              aiAnalyser.fftSize = 512;
              aiAnalyser.smoothingTimeConstant = 0.85;
              aiSource.connect(aiAnalyser);
              // Store both analysers
              analyserRef.current = { mic: analyserRef.current, ai: aiAnalyser };
              dataArrayRef.current = { 
                mic: dataArrayRef.current, 
                ai: new Uint8Array(aiAnalyser.frequencyBinCount) 
              };
            }
          } catch (error) {
            console.log('Could not capture AI audio stream:', error);
          }
        }
      } catch (error) {
        console.error('Audio setup failed:', error);
      }
    };

    setupAudioAnalysis();

    return () => {
      if (audioContextRef.current?.state !== 'closed') {
        audioContextRef.current?.close();
      }
    };
  }, [isSessionActive, microphoneStream, audioElement, isUserSpeaking, isAISpeaking]);

  // Update colors based on state
  useEffect(() => {
    if (!sphereRef.current) return;

    const material = sphereRef.current.material;
    
    if (isAISpeaking) {
      // AI Speaking - Vibrant cyan/turquoise matching the provided image
      material.uniforms.color1.value = new THREE.Color(0x009dd1); // Vibrant cyan
      material.uniforms.color2.value = new THREE.Color(0x00a8cc); // Bright cyan
      material.uniforms.color3.value = new THREE.Color(0x00b4d8); // Light cyan
      setCurrentState('AI Speaking');
    } else if (isUserSpeaking) {
      // User Speaking - Warm gradient (Red/Orange/Pink)
      material.uniforms.color1.value = new THREE.Color(0xef4444); // Red
      material.uniforms.color2.value = new THREE.Color(0xfb923c); // Orange
      material.uniforms.color3.value = new THREE.Color(0xec4899); // Pink
      setCurrentState('Listening');
    } else {
      // Idle - Cool neutral gradient
      material.uniforms.color1.value = new THREE.Color(0x64748b); // Slate
      material.uniforms.color2.value = new THREE.Color(0x94a3b8); // Light slate
      material.uniforms.color3.value = new THREE.Color(0x475569); // Dark slate
      setCurrentState('Ready');
    }
  }, [isUserSpeaking, isAISpeaking]);

  // Get audio amplitude
  const getAudioData = useCallback(() => {
    let maxAmplitude = 0;
    let combinedFrequencies = [];

    // Check if we have multiple analysers (mic + AI)
    if (analyserRef.current && typeof analyserRef.current === 'object' && analyserRef.current.mic) {
      // Check microphone audio
      if (dataArrayRef.current.mic) {
        analyserRef.current.mic.getByteFrequencyData(dataArrayRef.current.mic);
        let sum = 0;
        const length = dataArrayRef.current.mic.length;
        for (let i = 0; i < length; i++) {
          sum += dataArrayRef.current.mic[i];
        }
        const micAmplitude = Math.min((sum / length) / 128, 1);
        maxAmplitude = Math.max(maxAmplitude, micAmplitude);
      }

      // Check AI audio
      if (analyserRef.current.ai && dataArrayRef.current.ai) {
        analyserRef.current.ai.getByteFrequencyData(dataArrayRef.current.ai);
        let sum = 0;
        const length = dataArrayRef.current.ai.length;
        for (let i = 0; i < length; i++) {
          sum += dataArrayRef.current.ai[i];
        }
        const aiAmplitude = Math.min((sum / length) / 128, 1);
        maxAmplitude = Math.max(maxAmplitude, aiAmplitude);
      }
    } else if (analyserRef.current && dataArrayRef.current) {
      // Single analyser case
      analyserRef.current.getByteFrequencyData(dataArrayRef.current);
      let sum = 0;
      const length = dataArrayRef.current.length;
      for (let i = 0; i < length; i++) {
        sum += dataArrayRef.current[i];
      }
      maxAmplitude = Math.min((sum / length) / 128, 1);
    }

    // Always provide some animation when there's any audio activity
    if (maxAmplitude < 0.1 && (isAISpeaking || isUserSpeaking)) {
      const time = Date.now() * 0.001;
      const syntheticAmplitude = 0.3 + Math.sin(time * 8) * 0.2 + Math.sin(time * 12) * 0.1;
      const syntheticFrequencies = Array(8).fill(0).map((_, i) => 
        0.2 + Math.sin(time * (i + 1) * 2) * 0.15
      );
      return { amplitude: Math.abs(syntheticAmplitude), frequencies: syntheticFrequencies };
    }

    // Get frequency bands for morphing
    const bands = [];
    const bandCount = 8;
    const dataArray = dataArrayRef.current?.ai || dataArrayRef.current?.mic || dataArrayRef.current;
    if (dataArray) {
      const length = dataArray.length;
      for (let i = 0; i < bandCount; i++) {
        const start = Math.floor(i * length / bandCount);
        const end = Math.floor((i + 1) * length / bandCount);
        let bandSum = 0;
        for (let j = start; j < end; j++) {
          bandSum += dataArray[j];
        }
        bands.push(bandSum / (end - start) / 255);
      }
    }
    
    return { amplitude: maxAmplitude, frequencies: bands };
  }, [isAISpeaking, isUserSpeaking]);

  // Animation loop
  const animate = useCallback(() => {
    if (!sphereRef.current || !rendererRef.current || !sceneRef.current || !cameraRef.current) return;
    
    frameRef.current = requestAnimationFrame(animate);
    
    const time = Date.now() * 0.001;
    const { amplitude, frequencies } = getAudioData();
    
    // Update material uniforms
    sphereRef.current.material.uniforms.time.value = time;
    sphereRef.current.material.uniforms.intensity.value = 0.5 + amplitude * 0.5;
    
    // Rotation animation
    sphereRef.current.rotation.y = time * 0.3;
    sphereRef.current.rotation.x = Math.sin(time * 0.5) * 0.1;
    
    // Scale animation based on amplitude
    targetScaleRef.current = 1 + amplitude * 0.3;
    currentScaleRef.current += (targetScaleRef.current - currentScaleRef.current) * 0.1;
    sphereRef.current.scale.setScalar(currentScaleRef.current);
    
    // Vertex morphing for organic feel
    const positions = sphereRef.current.geometry.attributes.position;
    const originalPositions = originalPositionsRef.current;
    const noise = noiseRef.current;
    
    for (let i = 0; i < positions.count; i++) {
      const i3 = i * 3;
      const noiseData = noise[i];
      
      // Get frequency influence based on position
      const freqIndex = Math.floor(i % frequencies.length);
      const freqInfluence = frequencies[freqIndex] || 0;
      
      // Calculate displacement
      const displacement = 0.05 + (amplitude * 0.15) + (freqInfluence * 0.1);
      const noiseX = Math.sin(time * noiseData.speed + noiseData.x * 10) * displacement;
      const noiseY = Math.cos(time * noiseData.speed + noiseData.y * 10) * displacement;
      const noiseZ = Math.sin(time * noiseData.speed + noiseData.z * 10) * displacement;
      
      // Apply morphing
      positions.array[i3] = originalPositions[i3] + noiseX;
      positions.array[i3 + 1] = originalPositions[i3 + 1] + noiseY;
      positions.array[i3 + 2] = originalPositions[i3 + 2] + noiseZ;
    }
    
    positions.needsUpdate = true;
    sphereRef.current.geometry.computeVertexNormals();
    
    rendererRef.current.render(sceneRef.current, cameraRef.current);
  }, [getAudioData]);

  // Start animation when session is active
  useEffect(() => {
    if (isSessionActive) {
      animate();
    }
    
    return () => {
      if (frameRef.current) {
        cancelAnimationFrame(frameRef.current);
      }
    };
  }, [isSessionActive, animate]);

  return (
    <div className="flex flex-col items-center justify-center space-y-6">
      {/* Main 3D Canvas Container */}
      <div className="relative">
        <div 
          ref={containerRef}
          className="rounded-full overflow-hidden shadow-2xl"
          style={{
            width: '280px',
            height: '280px',
            background: isSessionActive 
              ? 'radial-gradient(circle, rgba(255,255,255,0.9) 0%, rgba(240,240,240,0.95) 100%)'
              : 'radial-gradient(circle, rgba(250,250,250,0.5) 0%, rgba(230,230,230,0.5) 100%)',
            filter: isSessionActive ? 'none' : 'grayscale(100%) opacity(0.3)',
            transition: 'all 0.5s ease-in-out',
            border: '1px solid rgba(0,0,0,0.1)'
          }}
        />
        
        {/* Glow effect overlay */}
        <div 
          className="absolute inset-0 rounded-full pointer-events-none"
          style={{
            background: isAISpeaking 
              ? 'radial-gradient(circle, rgba(0,157,209,0.15) 0%, transparent 70%)'
              : isUserSpeaking
              ? 'radial-gradient(circle, rgba(239,68,68,0.15) 0%, transparent 70%)'
              : 'none',
            transition: 'all 0.3s ease-in-out'
          }}
        />
        
        {/* State indicator */}
        <div className="absolute -bottom-2 left-1/2 transform -translate-x-1/2">
          <div className={`px-3 py-1 rounded-full text-xs font-medium backdrop-blur-sm transition-all duration-300 ${
            isAISpeaking ? 'bg-cyan-500/20 text-cyan-600 border border-cyan-500/30' :
            isUserSpeaking ? 'bg-red-500/20 text-red-400 border border-red-500/30' :
            'bg-gray-600/20 text-gray-400 border border-gray-600/30'
          }`}>
            {currentState}
          </div>
        </div>
        
        {/* Subtle pulse rings for active states */}
        {(isUserSpeaking || isAISpeaking) && (
          <>
            <div className="absolute inset-0 rounded-full animate-ping opacity-20"
              style={{
                border: `1px solid ${isAISpeaking ? '#009dd1' : '#ef4444'}`
              }}
            />
            <div className="absolute inset-0 rounded-full animate-ping opacity-10"
              style={{
                animationDelay: '0.5s',
                border: `1px solid ${isAISpeaking ? '#009dd1' : '#ef4444'}`
              }}
            />
          </>
        )}
      </div>
      
      {/* Instructions */}
      {!isSessionActive && (
        <div className="text-center text-gray-500 text-sm max-w-xs">
          Start a session to begin voice interaction
        </div>
      )}
    </div>
  );
}