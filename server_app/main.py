#!/usr/bin/env python3
"""
Camera Backend Server with GPS Support
A Flask server to receive photos and GPS location data from the camera app.
"""

from flask import Flask, request, jsonify
from flask_cors import CORS
import os
import uuid
import json
from datetime import datetime
from werkzeug.utils import secure_filename
import logging

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = Flask(__name__)
CORS(app)  # Enable CORS for all routes

# Configuration
UPLOAD_FOLDER = 'uploads'
METADATA_FOLDER = 'metadata'
MAX_FILE_SIZE = 16 * 1024 * 1024  # 16MB max file size
ALLOWED_EXTENSIONS = {'jpg', 'jpeg', 'png', 'gif', 'webp'}

app.config['UPLOAD_FOLDER'] = UPLOAD_FOLDER
app.config['METADATA_FOLDER'] = METADATA_FOLDER
app.config['MAX_CONTENT_LENGTH'] = MAX_FILE_SIZE

# Create directories if they don't exist
os.makedirs(UPLOAD_FOLDER, exist_ok=True)
os.makedirs(METADATA_FOLDER, exist_ok=True)

def allowed_file(filename):
    """Check if the file extension is allowed"""
    return '.' in filename and \
           filename.rsplit('.', 1)[1].lower() in ALLOWED_EXTENSIONS

def generate_unique_filename(original_filename):
    """Generate a unique filename to prevent conflicts"""
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    unique_id = str(uuid.uuid4())[:8]
    
    if original_filename and '.' in original_filename:
        extension = original_filename.rsplit('.', 1)[1].lower()
    else:
        extension = 'jpg'  # default extension
    
    return f"photo_{timestamp}_{unique_id}.{extension}"

def validate_gps_coordinates(latitude, longitude):
    """Validate GPS coordinates are within valid ranges"""
    try:
        lat = float(latitude)
        lon = float(longitude)
        
        if -90 <= lat <= 90 and -180 <= lon <= 180:
            return True, lat, lon
        else:
            return False, None, None
    except (ValueError, TypeError):
        return False, None, None

def save_photo_metadata(filename, metadata):
    """Save photo metadata to JSON file"""
    try:
        metadata_file = os.path.join(app.config['METADATA_FOLDER'], f"{filename}.json")
        with open(metadata_file, 'w') as f:
            json.dump(metadata, f, indent=2)
        return True
    except Exception as e:
        logger.error(f"Failed to save metadata for {filename}: {str(e)}")
        return False

def load_photo_metadata(filename):
    """Load photo metadata from JSON file"""
    try:
        metadata_file = os.path.join(app.config['METADATA_FOLDER'], f"{filename}.json")
        if os.path.exists(metadata_file):
            with open(metadata_file, 'r') as f:
                return json.load(f)
        return None
    except Exception as e:
        logger.error(f"Failed to load metadata for {filename}: {str(e)}")
        return None


# @app.after_request
# def add_security_headers(response):
#     response.headers['Cross-Origin-Opener-Policy'] = 'same-origin'
#     response.headers['Cross-Origin-Embedder-Policy'] = 'require-corp'
#     return response

@app.route('/')
def index():
    """Basic info endpoint"""
    return jsonify({
        'service': 'Camera Backend Server with GPS',
        'status': 'running',
        'features': ['photo_upload', 'gps_location', 'metadata_storage'],
        'endpoints': {
            'upload': '/upload (POST)',
            'health': '/health (GET)',
            'photos': '/photos (GET)',
            'photo_detail': '/photos/<filename> (GET)',
            'photos_with_gps': '/photos/gps (GET)'
        }
    })

@app.route('/health')
def health():
    """Health check endpoint"""
    return jsonify({
        'status': 'healthy',
        'timestamp': datetime.now().isoformat(),
        'upload_folder': os.path.abspath(UPLOAD_FOLDER),
        'metadata_folder': os.path.abspath(METADATA_FOLDER)
    })

@app.route('/upload', methods=['POST'])
def upload_photo():
    """Handle photo upload from camera app with GPS location data"""
    try:
        # Check if photo was sent
        if 'photo' not in request.files:
            logger.warning("No photo file in request")
            return jsonify({'error': 'No photo file provided'}), 400
        
        file = request.files['photo']
        
        # Check if file was actually selected
        if file.filename == '':
            logger.warning("Empty filename in request")
            return jsonify({'error': 'No file selected'}), 400
        
        # Validate file type
        if not allowed_file(file.filename):
            logger.warning(f"Invalid file type: {file.filename}")
            return jsonify({'error': 'Invalid file type. Allowed: jpg, jpeg, png, gif, webp'}), 400
        
        # Generate unique filename
        filename = generate_unique_filename(file.filename)
        secure_name = secure_filename(filename)
        
        # Save file
        file_path = os.path.join(app.config['UPLOAD_FOLDER'], secure_name)
        file.save(file_path)
        
        # Get file size
        file_size = os.path.getsize(file_path)
        
        # Process GPS location data
        gps_data = None
        location_status = request.form.get('location_status', 'unknown')
        
        if 'latitude' in request.form and 'longitude' in request.form:
            latitude = request.form.get('latitude')
            longitude = request.form.get('longitude')
            
            # Validate GPS coordinates
            is_valid, lat, lon = validate_gps_coordinates(latitude, longitude)
            
            if is_valid:
                gps_data = {
                    'latitude': lat,
                    'longitude': lon,
                    'accuracy': float(request.form.get('accuracy', 0)),
                    'gps_timestamp': request.form.get('gps_timestamp'),
                    'location_status': location_status
                }
                logger.info(f"GPS data received: {lat:.6f}, {lon:.6f} (accuracy: {gps_data['accuracy']}m)")
            else:
                logger.warning(f"Invalid GPS coordinates: lat={latitude}, lon={longitude}")
                gps_data = {'error': 'Invalid GPS coordinates', 'location_status': location_status}
        else:
            logger.info(f"No GPS data provided (status: {location_status})")
        
        # Create metadata
        metadata = {
            'filename': secure_name,
            'original_filename': file.filename,
            'size': file_size,
            'upload_timestamp': datetime.now().isoformat(),
            'capture_timestamp': request.form.get('capture_timestamp'),
            'location_status': location_status,
            'gps_data': gps_data
        }
        
        # Save metadata
        metadata_saved = save_photo_metadata(secure_name, metadata)
        if not metadata_saved:
            logger.warning(f"Failed to save metadata for {secure_name}")
        
        # Prepare response
        response_data = {
            'success': True,
            'message': 'Photo uploaded successfully',
            'filename': secure_name,
            'size': file_size,
            'timestamp': datetime.now().isoformat(),
            'location_status': location_status
        }
        
        # Include GPS info in response if available
        if gps_data and 'latitude' in gps_data:
            response_data['gps'] = {
                'latitude': gps_data['latitude'],
                'longitude': gps_data['longitude'],
                'accuracy': gps_data['accuracy']
            }
        
        logger.info(f"Photo uploaded successfully: {secure_name} ({file_size} bytes) - Location: {location_status}")
        
        return jsonify(response_data), 200
        
    except Exception as e:
        logger.error(f"Upload error: {str(e)}")
        return jsonify({'error': 'Internal server error'}), 500

@app.route('/photos')
def list_photos():
    """List all uploaded photos with their metadata"""
    try:
        photos = []
        upload_dir = app.config['UPLOAD_FOLDER']
        
        if os.path.exists(upload_dir):
            for filename in os.listdir(upload_dir):
                if allowed_file(filename):
                    file_path = os.path.join(upload_dir, filename)
                    file_stat = os.stat(file_path)
                    
                    # Load metadata if available
                    metadata = load_photo_metadata(filename)
                    
                    photo_info = {
                        'filename': filename,
                        'size': file_stat.st_size,
                        'modified': datetime.fromtimestamp(file_stat.st_mtime).isoformat()
                    }
                    
                    # Add metadata if available
                    if metadata:
                        photo_info['upload_timestamp'] = metadata.get('upload_timestamp')
                        photo_info['capture_timestamp'] = metadata.get('capture_timestamp')
                        photo_info['location_status'] = metadata.get('location_status', 'unknown')
                        
                        # Add GPS data if available and valid
                        gps_data = metadata.get('gps_data')
                        if gps_data and isinstance(gps_data, dict) and 'latitude' in gps_data:
                            photo_info['gps'] = {
                                'latitude': gps_data['latitude'],
                                'longitude': gps_data['longitude'],
                                'accuracy': gps_data['accuracy']
                            }
                    
                    photos.append(photo_info)
        
        # Sort by modification time (newest first)
        photos.sort(key=lambda x: x['modified'], reverse=True)
        
        # Calculate statistics
        total_size = sum(photo['size'] for photo in photos)
        photos_with_gps = sum(1 for photo in photos if 'gps' in photo)
        
        return jsonify({
            'photos': photos,
            'count': len(photos),
            'total_size': total_size,
            'photos_with_gps': photos_with_gps
        })
        
    except Exception as e:
        logger.error(f"Error listing photos: {str(e)}")
        return jsonify({'error': 'Failed to list photos'}), 500

@app.route('/photos/gps')
def list_photos_with_gps():
    """List only photos that have GPS location data"""
    try:
        photos_with_gps = []
        upload_dir = app.config['UPLOAD_FOLDER']
        
        if os.path.exists(upload_dir):
            for filename in os.listdir(upload_dir):
                if allowed_file(filename):
                    metadata = load_photo_metadata(filename)
                    
                    if metadata and metadata.get('gps_data') and isinstance(metadata['gps_data'], dict):
                        gps_data = metadata['gps_data']
                        if 'latitude' in gps_data and 'longitude' in gps_data:
                            file_path = os.path.join(upload_dir, filename)
                            file_stat = os.stat(file_path)
                            
                            photo_info = {
                                'filename': filename,
                                'size': file_stat.st_size,
                                'upload_timestamp': metadata.get('upload_timestamp'),
                                'capture_timestamp': metadata.get('capture_timestamp'),
                                'gps': {
                                    'latitude': gps_data['latitude'],
                                    'longitude': gps_data['longitude'],
                                    'accuracy': gps_data['accuracy'],
                                    'timestamp': gps_data.get('gps_timestamp')
                                }
                            }
                            photos_with_gps.append(photo_info)
        
        # Sort by upload time (newest first)
        photos_with_gps.sort(key=lambda x: x['upload_timestamp'] or '', reverse=True)
        
        return jsonify({
            'photos': photos_with_gps,
            'count': len(photos_with_gps)
        })
        
    except Exception as e:
        logger.error(f"Error listing GPS photos: {str(e)}")
        return jsonify({'error': 'Failed to list GPS photos'}), 500

@app.route('/photos/<filename>')
def get_photo_detail(filename):
    """Get detailed information about a specific photo"""
    try:
        secure_name = secure_filename(filename)
        file_path = os.path.join(app.config['UPLOAD_FOLDER'], secure_name)
        
        if not os.path.exists(file_path) or not allowed_file(secure_name):
            return jsonify({'error': 'Photo not found'}), 404
        
        # Get file info
        file_stat = os.stat(file_path)
        
        # Load metadata
        metadata = load_photo_metadata(secure_name)
        
        photo_detail = {
            'filename': secure_name,
            'size': file_stat.st_size,
            'modified': datetime.fromtimestamp(file_stat.st_mtime).isoformat(),
            'path': f"/photos/{secure_name}"
        }
        
        # Add metadata if available
        if metadata:
            photo_detail.update({
                'original_filename': metadata.get('original_filename'),
                'upload_timestamp': metadata.get('upload_timestamp'),
                'capture_timestamp': metadata.get('capture_timestamp'),
                'location_status': metadata.get('location_status', 'unknown')
            })
            
            # Add GPS data if available
            gps_data = metadata.get('gps_data')
            if gps_data and isinstance(gps_data, dict) and 'latitude' in gps_data:
                photo_detail['gps'] = {
                    'latitude': gps_data['latitude'],
                    'longitude': gps_data['longitude'],
                    'accuracy': gps_data['accuracy'],
                    'timestamp': gps_data.get('gps_timestamp')
                }
        
        return jsonify(photo_detail)
        
    except Exception as e:
        logger.error(f"Error getting photo detail: {str(e)}")
        return jsonify({'error': 'Failed to get photo details'}), 500

@app.route('/photos/<filename>/download')
def download_photo(filename):
    """Serve a specific photo file for download"""
    try:
        secure_name = secure_filename(filename)
        file_path = os.path.join(app.config['UPLOAD_FOLDER'], secure_name)
        
        if os.path.exists(file_path) and allowed_file(secure_name):
            return app.send_static_file(f"../uploads/{secure_name}")
        else:
            return jsonify({'error': 'Photo not found'}), 404
            
    except Exception as e:
        logger.error(f"Error serving photo: {str(e)}")
        return jsonify({'error': 'Failed to serve photo'}), 500

@app.errorhandler(413)
def too_large(e):
    """Handle file too large error"""
    return jsonify({'error': 'File too large. Maximum size is 16MB'}), 413

@app.errorhandler(500)
def internal_error(e):
    """Handle internal server errors"""
    return jsonify({'error': 'Internal server error'}), 500

if __name__ == '__main__':
    print("Camera Backend Server with GPS Support")
    print("====================================")
    print(f"Upload folder: {os.path.abspath(UPLOAD_FOLDER)}")
    print(f"Metadata folder: {os.path.abspath(METADATA_FOLDER)}")
    print(f"Max file size: {MAX_FILE_SIZE // (1024*1024)}MB")
    print(f"Allowed extensions: {', '.join(ALLOWED_EXTENSIONS)}")
    print("\nFeatures:")
    print("  ✓ Photo upload with GPS location")
    print("  ✓ Metadata storage (JSON)")
    print("  ✓ GPS coordinate validation")
    print("  ✓ Location-based photo queries")
    print("\nEndpoints:")
    print("  GET  /                    - Server info")
    print("  GET  /health              - Health check")
    print("  POST /upload              - Upload photo with GPS")
    print("  GET  /photos              - List all photos")
    print("  GET  /photos/gps          - List photos with GPS")
    print("  GET  /photos/<filename>   - Get photo details")
    print("  GET  /photos/<filename>/download - Download photo")
    print(f"\nStarting server on http://localhost:3000")
    print("Press Ctrl+C to stop")
    
    # Run in debug mode for development
    app.run(debug=True, host='0.0.0.0', port=8765)