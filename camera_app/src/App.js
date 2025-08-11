import React, { useState, useRef, useCallback, useEffect } from "react";
import cv from "@techstark/opencv-js";
import { Tensor, InferenceSession } from "onnxruntime-web";
import Loader from "./components/loader";
import { detectImage } from "./utils/detect";
import { download } from "./utils/download";
import "./style/App.css";
import Webcam from "react-webcam";

const App = () => {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState({ text: "Loading OpenCV.js", progress: null });
  const [image, setImage] = useState(null);
  const [cameraMode, setCameraMode] = useState(false);
  const [facingMode, setFacingMode] = useState("environment");
  const [status, setStatus] = useState({ message: "Initializing camera...", type: "loading" });
  const [isDetecting, setIsDetecting] = useState(false);
  const [locationStatus, setLocationStatus] = useState("unknown"); // "unknown", "granted", "denied", "unavailable"
  
  const inputImage = useRef(null);
  const imageRef = useRef(null);
  const canvasRef = useRef(null);
  const webcamRef = useRef(null);
  const detectionIntervalRef = useRef(null);

  // Configs
  const modelName = "best.onnx";
  const modelInputShape = [1, 3, 640, 640];
  const topk = 100;
  const iouThreshold = 0.45;
  const scoreThreshold = 0.25;
  // const serverUrl = 'https://oriented-ample-bream.ngrok-free.app/upload'; // Change this to your server URL
  const serverUrl = 'https://6eeec926e96c.ngrok-free.app/upload';

  function setupCanvasResize(canvas) {
    function resizeCanvas() {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      
      // Optionally, redraw your content here
      // draw(); 
    }
  
    window.addEventListener('resize', resizeCanvas);
    
    // Call once to set initial size
    resizeCanvas();
  }

  // Get current GPS location
  const getCurrentLocation = useCallback(() => {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        setLocationStatus("unavailable");
        reject(new Error("Geolocation is not supported by this browser"));
        return;
      }

      const options = {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 300000 // 5 minutes
      };

      navigator.geolocation.getCurrentPosition(
        (position) => {
          setLocationStatus("granted");
          resolve({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy,
            timestamp: position.timestamp
          });
        },
        (error) => {
          setLocationStatus("denied");
          console.error("Location error:", error);
          
          let errorMessage = "Location access denied";
          switch (error.code) {
            case error.PERMISSION_DENIED:
              errorMessage = "Location access denied by user";
              break;
            case error.POSITION_UNAVAILABLE:
              errorMessage = "Location information unavailable";
              break;
            case error.TIMEOUT:
              errorMessage = "Location request timed out";
              break;
          }
          
          reject(new Error(errorMessage));
        },
        options
      );
    });
  }, []);

  // Check location permission on camera mode start
  const checkLocationPermission = useCallback(async () => {
    try {
      await getCurrentLocation();
    } catch (error) {
      console.log("Location permission check:", error.message);
    }
  }, [getCurrentLocation]);

  // Process frame for detection
  const processFrame = useCallback(() => {
    if (!webcamRef.current || !session || !canvasRef.current) return;
    
    const imageSrc = webcamRef.current.getScreenshot();
    if (!imageSrc) return;

    // Create a temporary image element
    const img = new Image();
    img.onload = () => {
      detectImage(
        img,
        canvasRef.current,
        session,
        topk,
        iouThreshold,
        scoreThreshold,
        modelInputShape
      );
    };
    img.src = imageSrc;
  }, [session, topk, iouThreshold, scoreThreshold, modelInputShape]);

  // Start continuous detection
  const startDetection = useCallback(() => {
    if (isDetecting) return;
    
    setIsDetecting(true);
    console.log('Starting detection loop...');
    
    // Process frames continuously
    const detectLoop = () => {
      processFrame();
      detectionIntervalRef.current = requestAnimationFrame(detectLoop);
    };
    
    detectLoop();
  }, [isDetecting, processFrame]);

  // Stop continuous detection
  const stopDetection = useCallback(() => {
    if (detectionIntervalRef.current) {
      cancelAnimationFrame(detectionIntervalRef.current);
      detectionIntervalRef.current = null;
    }
    setIsDetecting(false);
    console.log('Stopped detection loop');
  }, []);

  // Enable camera mode
  const enableCameraMode = useCallback(() => {
    setCameraMode(true);
    setStatus({ message: "Initializing camera...", type: "loading" });
    // Check location permission when starting camera
    checkLocationPermission();
  }, [checkLocationPermission]);

  // Exit camera mode
  const exitCameraMode = useCallback(() => {
    stopDetection();
    setCameraMode(false);
    setImage(null);
    setLocationStatus("unknown");
  }, [stopDetection]);

  // Flip camera
  const flipCamera = useCallback(() => {
    stopDetection();
    setFacingMode(prev => prev === "user" ? "environment" : "user");
    setStatus({ message: "Switching camera...", type: "loading" });
  }, [stopDetection]);

  // Capture and upload photo with GPS coordinates
  const capturePhoto = useCallback(async () => {
    if (!webcamRef.current) {
      setStatus({ message: "Camera not ready", type: "error" });
      return;
    }

    console.log('Capturing photo...');
    setStatus({ message: "Capturing photo...", type: "loading" });

    // Get raw image without annotations
    const rawImageSrc = webcamRef.current.getScreenshot();
    if (!rawImageSrc) {
      setStatus({ message: "Failed to capture photo", type: "error" });
      return;
    }

    // Convert base64 to blob
    const base64Response = await fetch(rawImageSrc);
    const blob = await base64Response.blob();

    // Try to get current GPS location
    let locationData = null;
    try {
      setStatus({ message: "Getting location...", type: "loading" });
      locationData = await getCurrentLocation();
      console.log('Location obtained:', locationData);
    } catch (error) {
      console.warn('Could not get location:', error.message);
      // Continue without location data
    }

    // Upload photo with location data
    setStatus({ message: "Uploading photo...", type: "loading" });
    
    const formData = new FormData();
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `photo-${timestamp}.jpg`;
    
    formData.append('photo', blob, filename);
    
    // Add location data if available
    if (locationData) {
      formData.append('latitude', locationData.latitude.toString());
      formData.append('longitude', locationData.longitude.toString());
      formData.append('accuracy', locationData.accuracy.toString());
      formData.append('gps_timestamp', new Date(locationData.timestamp).toISOString());
    }
    
    // Add capture timestamp
    formData.append('capture_timestamp', new Date().toISOString());
    
    // Add location status for server logging
    formData.append('location_status', locationStatus);

    try {
      const response = await fetch(serverUrl, {
        method: 'POST',
        body: formData
      });

      if (response.ok) {
        const result = await response.json();
        const locationInfo = locationData 
          ? ` (${locationData.latitude.toFixed(6)}, ${locationData.longitude.toFixed(6)})` 
          : ' (no location)';
        setStatus({ 
          message: `Photo uploaded: ${result.filename}${locationInfo}`, 
          type: "success" 
        });
        setTimeout(() => setStatus({ message: "Camera ready", type: "success" }), 3000);
      } else {
        throw new Error(`Server error: ${response.status}`);
      }
    } catch (error) {
      console.error('Upload failed:', error);
      setStatus({ message: "Upload failed - check server connection", type: "error" });
      setTimeout(() => setStatus({ message: "Camera ready", type: "success" }), 3000);
    }
  }, [serverUrl, getCurrentLocation, locationStatus]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopDetection();
    };
  }, [stopDetection]);

  // wait until opencv.js initialized
  cv["onRuntimeInitialized"] = async () => {
    const baseModelURL = `${process.env.PUBLIC_URL}/model`;

    // create session
    const arrBufNet = await download(
      `${baseModelURL}/${modelName}`,
      ["Loading YOLOv8 Segmentation model", setLoading]
    );
    const yolov8 = await InferenceSession.create(arrBufNet);
    const arrBufNMS = await download(
      `${baseModelURL}/nms-yolov8.onnx`,
      ["Loading NMS model", setLoading]
    );
    const nms = await InferenceSession.create(arrBufNMS);

    // warmup main model
    setLoading({ text: "Warming up model...", progress: null });
    const tensor = new Tensor(
      "float32",
      new Float32Array(modelInputShape.reduce((a, b) => a * b)),
      modelInputShape
    );
    await yolov8.run({ images: tensor });

    setSession({ net: yolov8, nms: nms });
    setLoading(null);
    const myCanvas = document.getElementById('canvas');
    setupCanvasResize(myCanvas);
  };

  // Get location status indicator
  const getLocationStatusIndicator = () => {
    switch (locationStatus) {
      case "granted":
        return "📍";
      case "denied":
        return "🚫";
      case "unavailable":
        return "❌";
      default:
        return "❓";
    }
  };

  // Camera mode UI
  if (cameraMode) {
    return (
      <div style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: '#000',
        overflow: 'hidden'
      }}>
        {/* Camera View */}
        <div style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}>
          <Webcam
            ref={webcamRef}
            audio={false}
            screenshotFormat="image/jpeg"
            screenshotQuality={0.92}
            videoConstraints={{
              facingMode: facingMode,
              width: { ideal: 1920 },
              height: { ideal: 1080 }
            }}
            onUserMedia={() => {
              console.log('Webcam ready');
              setStatus({ message: "Camera ready", type: "success" });
              if (session && !isDetecting) {
                console.log('Starting detection after webcam ready');
                setTimeout(() => startDetection(), 500);
              }
            }}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover'
            }}
          />
          
          {/* Detection overlay canvas */}
          <canvas
            id="canvas"
            ref={canvasRef}
            width={window.screen.width}
            height={window.screen.height}
            style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              width: 'auto',
              height: 'auto',
              maxWidth: '100%',
              maxHeight: '100%',
              objectFit: 'contain',
              pointerEvents: 'none'
            }}
          />
        </div>

        {/* Status bar */}
        <div style={{
          position: 'absolute',
          top: '20px',
          left: '20px',
          right: '20px',
          textAlign: 'center',
          background: 'rgba(0,0,0,0.7)',
          padding: '10px',
          borderRadius: '10px',
          fontSize: '14px',
          color: status.type === 'error' ? '#ff4444' : 
                 status.type === 'success' ? '#44ff44' : 
                 status.type === 'loading' ? '#ffaa44' : 'white',
          zIndex: 10
        }}>
          {status.message}
        </div>

        {/* Location status indicator */}
        <div style={{
          position: 'absolute',
          top: '80px',
          right: '20px',
          background: 'rgba(0,0,0,0.7)',
          padding: '8px 12px',
          borderRadius: '20px',
          fontSize: '12px',
          color: 'white',
          zIndex: 10,
          display: 'flex',
          alignItems: 'center',
          gap: '5px'
        }}>
          <span>{getLocationStatusIndicator()}</span>
          <span>
            {locationStatus === "granted" && "GPS Ready"}
            {locationStatus === "denied" && "GPS Denied"}
            {locationStatus === "unavailable" && "GPS Unavailable"}
            {locationStatus === "unknown" && "GPS Checking..."}
          </span>
        </div>

        {/* Exit button */}
        <button
          onClick={exitCameraMode}
          style={{
            position: 'absolute',
            top: '20px',
            left: '20px',
            width: '40px',
            height: '40px',
            borderRadius: '50%',
            border: '2px solid white',
            background: 'rgba(0,0,0,0.5)',
            color: 'white',
            cursor: 'pointer',
            fontSize: '20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 11
          }}
        >
          ✕
        </button>

        {/* Flip camera button */}
        <button
          onClick={flipCamera}
          title="Switch Camera"
          style={{
            position: 'absolute',
            top: '20px',
            right: '20px',
            width: '50px',
            height: '50px',
            borderRadius: '50%',
            border: '2px solid white',
            background: 'rgba(0,0,0,0.5)',
            color: 'white',
            cursor: 'pointer',
            fontSize: '24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 11
          }}
        >
          🔄
        </button>

        {/* Controls */}
        <div style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          padding: '30px',
          background: 'linear-gradient(transparent, rgba(0,0,0,0.7))',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 10
        }}>
          <button
            onClick={capturePhoto}
            style={{
              width: '80px',
              height: '80px',
              borderRadius: '50%',
              border: '4px solid white',
              background: 'white',
              cursor: 'pointer',
              position: 'relative',
              transition: 'transform 0.2s ease'
            }}
            onMouseDown={(e) => e.currentTarget.style.transform = 'scale(0.95)'}
            onMouseUp={(e) => e.currentTarget.style.transform = 'scale(1)'}
            onMouseLeave={(e) => e.currentTarget.style.transform = 'scale(1)'}
          >
            <div style={{
              position: 'absolute',
              top: '6px',
              left: '6px',
              right: '6px',
              bottom: '6px',
              borderRadius: '50%',
              background: '#ff4444'
            }} />
          </button>
        </div>
      </div>
    );
  }

  // Original app UI
  return (
    <div className="App">
      {loading && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.8)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          pointerEvents: loading ? 'auto' : 'none'
        }}>
          <Loader>
            {loading.progress ? `${loading.text} - ${loading.progress}%` : loading.text}
          </Loader>
        </div>
      )}
      <div className="header">
      </div>

      <div className="content">
        <button 
          onClick={enableCameraMode}
          disabled={!session}
          style={{
            padding: '15px 30px',
            fontSize: '18px',
            background: session ? '#007bff' : '#cccccc',
            color: 'white',
            border: 'none',
            borderRadius: '8px',
            cursor: session ? 'pointer' : 'not-allowed',
            marginBottom: '20px',
            position: 'relative',
            zIndex: 1
          }}
        >
          {session ? 'Start NYC ClearPath' : 'Loading Models...'}
        </button>
        
        <img
          ref={imageRef}
          src="#"
          alt=""
          style={{ display: image && !cameraMode ? "block" : "none" }}
          onLoad={() => {
            if (!cameraMode && session && canvasRef.current) {
              detectImage(
                imageRef.current,
                canvasRef.current,
                session,
                topk,
                iouThreshold,
                scoreThreshold,
                modelInputShape
              );
            }
          }}
        />
        <canvas
          id="canvas"
          width={modelInputShape[2]}
          height={modelInputShape[3]}
          ref={canvasRef}
          style={{ display: !cameraMode ? 'block' : 'none' }}
        />
      </div>

      <input
        type="file"
        ref={inputImage}
        accept="image/*"
        style={{ display: "none" }}
        onChange={(e) => {
          if (image) {
            URL.revokeObjectURL(image);
            setImage(null);
          }

          const url = URL.createObjectURL(e.target.files[0]);
          imageRef.current.src = url;
          setImage(url);
        }}
      />
{/*       <div className="btn-container">
        <button
          onClick={() => {
            inputImage.current.click();
          }}
          disabled={!session}
          style={{
            opacity: session ? 1 : 0.5,
            cursor: session ? 'pointer' : 'not-allowed'
          }}
        >
          {session ? 'Open local image' : 'Loading...'}
        </button>
        {image && !cameraMode && (
          <button
            onClick={() => {
              inputImage.current.value = "";
              imageRef.current.src = "#";
              URL.revokeObjectURL(image);
              setImage(null);
            }}
          >
            Close image
          </button>
        )}
      </div> */}
    </div>
  );
};

export default App;