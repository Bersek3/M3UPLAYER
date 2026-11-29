/* FSR 1 EASU and RCAS adapted from AMD's MIT-licensed ffx_fsr1.h.
 * Copyright (c) 2021 Advanced Micro Devices, Inc. See vendor/FSR1-LICENSE.txt.
 */
(function (root) {
    'use strict';

    const vertex = `
        attribute vec2 position;
        void main() { gl_Position = vec4(position, 0.0, 1.0); }
    `;
    const sampling = `
        precision highp float;
        uniform sampler2D image;
        uniform vec2 inputSize;
        vec3 samplePixel(vec2 pixel) {
            return texture2D(image, (pixel + 0.5) / inputSize).rgb;
        }
        float luma(vec3 color) { return dot(color, vec3(0.5, 1.0, 0.5)); }
    `;
    const easu = sampling + `
        uniform vec2 outputSize;
        void gradient(inout vec2 direction, inout float lengthSum, float weight,
                      float a, float b, float c, float d, float e) {
            vec2 delta = vec2(d - b, e - a);
            vec2 extent = max(abs(vec2(d - c, e - c)), abs(vec2(c - b, c - a)));
            vec2 strength = clamp(abs(delta) / max(extent, vec2(0.00001)), 0.0, 1.0);
            direction += delta * weight;
            lengthSum += dot(strength, strength) * weight;
        }
        void tap(inout vec3 color, inout float sum, vec2 offset, vec2 direction,
                 vec2 anisotropy, float lobe, vec3 sampleColor) {
            vec2 v = vec2(dot(offset, direction), dot(offset, vec2(-direction.y, direction.x)));
            v *= anisotropy;
            float d2 = min(dot(v, v), 1.0 / lobe);
            float base = 0.4 * d2 - 1.0;
            float window = lobe * d2 - 1.0;
            float weight = (1.5625 * base * base - 0.5625) * window * window;
            color += sampleColor * weight;
            sum += weight;
        }
        void main() {
            vec2 point = gl_FragCoord.xy * inputSize / outputSize - 0.5;
            vec2 pixel = floor(point);
            vec2 p = fract(point);
            vec3 b = samplePixel(pixel + vec2(0.0, -1.0));
            vec3 c = samplePixel(pixel + vec2(1.0, -1.0));
            vec3 e = samplePixel(pixel + vec2(-1.0, 0.0));
            vec3 f = samplePixel(pixel);
            vec3 g = samplePixel(pixel + vec2(1.0, 0.0));
            vec3 h = samplePixel(pixel + vec2(2.0, 0.0));
            vec3 i = samplePixel(pixel + vec2(-1.0, 1.0));
            vec3 j = samplePixel(pixel + vec2(0.0, 1.0));
            vec3 k = samplePixel(pixel + vec2(1.0, 1.0));
            vec3 l = samplePixel(pixel + vec2(2.0, 1.0));
            vec3 n = samplePixel(pixel + vec2(0.0, 2.0));
            vec3 o = samplePixel(pixel + vec2(1.0, 2.0));
            vec2 direction = vec2(0.0);
            float len = 0.0;
            gradient(direction, len, (1.0-p.x)*(1.0-p.y), luma(b), luma(e), luma(f), luma(g), luma(j));
            gradient(direction, len, p.x*(1.0-p.y), luma(c), luma(f), luma(g), luma(h), luma(k));
            gradient(direction, len, (1.0-p.x)*p.y, luma(f), luma(i), luma(j), luma(k), luma(n));
            gradient(direction, len, p.x*p.y, luma(g), luma(j), luma(k), luma(l), luma(o));
            float magnitude = dot(direction, direction);
            direction = magnitude < 0.000030517578125 ? vec2(1.0, 0.0) : direction * inversesqrt(magnitude);
            len = 0.25 * len * len;
            float stretch = 1.0 / max(abs(direction.x), abs(direction.y));
            vec2 anisotropy = vec2(1.0 + (stretch - 1.0)*len, 1.0 - 0.5*len);
            float lobe = 0.5 - 0.29 * len;
            vec3 color = vec3(0.0);
            float sum = 0.0;
            tap(color, sum, vec2(0.0,-1.0)-p, direction, anisotropy, lobe, b);
            tap(color, sum, vec2(1.0,-1.0)-p, direction, anisotropy, lobe, c);
            tap(color, sum, vec2(-1.0,0.0)-p, direction, anisotropy, lobe, e);
            tap(color, sum, vec2(0.0,0.0)-p, direction, anisotropy, lobe, f);
            tap(color, sum, vec2(1.0,0.0)-p, direction, anisotropy, lobe, g);
            tap(color, sum, vec2(2.0,0.0)-p, direction, anisotropy, lobe, h);
            tap(color, sum, vec2(-1.0,1.0)-p, direction, anisotropy, lobe, i);
            tap(color, sum, vec2(0.0,1.0)-p, direction, anisotropy, lobe, j);
            tap(color, sum, vec2(1.0,1.0)-p, direction, anisotropy, lobe, k);
            tap(color, sum, vec2(2.0,1.0)-p, direction, anisotropy, lobe, l);
            tap(color, sum, vec2(0.0,2.0)-p, direction, anisotropy, lobe, n);
            tap(color, sum, vec2(1.0,2.0)-p, direction, anisotropy, lobe, o);
            gl_FragColor = vec4(clamp(color / sum, min(min(f,g),min(j,k)), max(max(f,g),max(j,k))), 1.0);
        }
    `;
    const deblock = sampling + `
        uniform float deblockStrength;
        float filterWeight(float difference) {
            return 1.0 - smoothstep(4.0 / 255.0, 18.0 / 255.0, abs(difference));
        }
        void main() {
            vec2 pixel = floor(gl_FragCoord.xy);
            vec3 center = samplePixel(pixel);
            vec3 lumaWeights = vec3(0.2126, 0.7152, 0.0722);
            float y = dot(center, lumaWeights);
            vec4 delta = vec4(
                dot(samplePixel(pixel + vec2(-1.0, 0.0)), lumaWeights),
                dot(samplePixel(pixel + vec2(1.0, 0.0)), lumaWeights),
                dot(samplePixel(pixel + vec2(0.0, -1.0)), lumaWeights),
                dot(samplePixel(pixel + vec2(0.0, 1.0)), lumaWeights)
            ) - y;
            vec4 weight = vec4(filterWeight(delta.x), filterWeight(delta.y),
                               filterWeight(delta.z), filterWeight(delta.w));
            float correction = deblockStrength * dot(delta, weight) / (2.0 + dot(weight, vec4(1.0)));
            gl_FragColor = vec4(clamp(center + correction, 0.0, 1.0), 1.0);
        }
    `;
    const rcas = sampling + `
        uniform float sharpnessStops;
        uniform vec2 ditherPhase;
        float bayer2(vec2 pixel) {
            vec2 bit = mod(pixel, 2.0);
            return 2.0 * bit.x + 3.0 * bit.y - 4.0 * bit.x * bit.y;
        }
        void main() {
            vec2 pixel = floor(gl_FragCoord.xy);
            vec3 b = samplePixel(pixel + vec2(0.0, -1.0));
            vec3 d = samplePixel(pixel + vec2(-1.0, 0.0));
            vec3 e = samplePixel(pixel);
            vec3 f = samplePixel(pixel + vec2(1.0, 0.0));
            vec3 h = samplePixel(pixel + vec2(0.0, 1.0));
            vec3 low = min(min(b,d),min(f,h));
            vec3 high = max(max(b,d),max(f,h));
            vec3 hitMin = min(low,e) / max(4.0*high, vec3(0.00001));
            vec3 hitMax = (max(high,e)-1.0) / max(4.0*(1.0-low), vec3(0.00001));
            vec3 limits = max(-hitMin,hitMax);
            float lobe = clamp(max(limits.r,max(limits.g,limits.b)), -0.1875, 0.0);
            float bL = luma(b), dL = luma(d), eL = luma(e), fL = luma(f), hL = luma(h);
            float range = max(eL,max(max(bL,dL),max(fL,hL))) - min(eL,min(min(bL,dL),min(fL,hL)));
            float noise = clamp(abs((bL+dL+fL+hL)*0.25-eL) / max(range,0.00001), 0.0, 1.0);
            lobe *= exp2(-sharpnessStops) * (1.0 - 0.5*noise);
            vec3 color = (lobe*(b+d+f+h)+e)/(4.0*lobe+1.0);
            vec2 pattern = pixel + ditherPhase;
            float dither = ((4.0 * bayer2(pattern) + bayer2(floor(pattern * 0.5)) + 0.5) / 16.0 - 0.5) / 255.0;
            gl_FragColor = vec4(clamp(color + dither, 0.0, 1.0), 1.0);
        }
    `;

    function create(canvas, width, height) {
        const options = {
            alpha: false, antialias: false, depth: false, stencil: false,
            powerPreference: 'high-performance', preserveDrawingBuffer: false, failIfMajorPerformanceCaveat: true
        };
        const gl2 = canvas.getContext('webgl2', options);
        const gl = gl2 || canvas.getContext('webgl', options);
        if (!gl) throw new Error('WebGL unavailable');
        const resources = [];
        function allocate(resource, destroy) {
            if (!resource) throw new Error('Could not allocate FSR resources');
            resources.push(() => destroy.call(gl, resource));
            return resource;
        }
        function close() {
            for (const release of resources.splice(0).reverse()) release();
        }
        function shader(type, source) {
            const stage = allocate(gl.createShader(type), gl.deleteShader);
            gl.shaderSource(stage, source);
            gl.compileShader(stage);
            if (!gl.getShaderParameter(stage, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(stage));
            return stage;
        }
        function pass(vs, fragment) {
            const source = gl2 ? '#version 300 es\nprecision highp float;\nout vec4 outputColor;\n' +
                fragment.replaceAll('texture2D', 'texture').replaceAll('gl_FragColor', 'outputColor') : fragment;
            const program = allocate(gl.createProgram(), gl.deleteProgram);
            gl.attachShader(program, vs);
            gl.attachShader(program, shader(gl.FRAGMENT_SHADER, source));
            gl.bindAttribLocation(program, 0, 'position');
            gl.linkProgram(program);
            if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
            return { program, input: gl.getUniformLocation(program, 'inputSize'), output: gl.getUniformLocation(program, 'outputSize') };
        }
        function texture() {
            const result = allocate(gl.createTexture(), gl.deleteTexture);
            gl.bindTexture(gl.TEXTURE_2D, result);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            return result;
        }
        function target() {
            const image = texture();
            const framebuffer = allocate(gl.createFramebuffer(), gl.deleteFramebuffer);
            return { image, framebuffer, width: 0, height: 0 };
        }
        function prepareTarget(output, w, h) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, output.framebuffer);
            if (output.width !== w || output.height !== h) {
                gl.bindTexture(gl.TEXTURE_2D, output.image);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
                gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, output.image, 0);
                if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('FSR framebuffer unavailable');
                output.width = w;
                output.height = h;
            }
            gl.viewport(0, 0, w, h);
        }
        try {
            const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
            const viewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
            if (width > limit || height > limit || width > viewport[0] || height > viewport[1] ||
                gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) throw new Error('4K buffer unavailable');
            const vs = shader(gl.VERTEX_SHADER, gl2 ? '#version 300 es\n' + vertex.replace('attribute', 'in') : vertex);
            const upscale = pass(vs, easu);
            const sharpen = pass(vs, rcas);
            const sharpness = gl.getUniformLocation(sharpen.program, 'sharpnessStops');
            const ditherPhase = gl.getUniformLocation(sharpen.program, 'ditherPhase');
            const triangle = allocate(gl.createBuffer(), gl.deleteBuffer);
            gl.bindBuffer(gl.ARRAY_BUFFER, triangle);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            const videoTexture = texture();
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
            let sourceWidth = 0, sourceHeight = 0;
            let deblockPass, deblockStrength, filtered, scaled;
            let framePhase = 0;
            return {
                draw(video, stops = 0.6, cleanupStrength = 0) {
                    if (gl.isContextLost()) throw new Error('WebGL context lost');
                    gl.bindTexture(gl.TEXTURE_2D, videoTexture);
                    if (sourceWidth !== video.videoWidth || sourceHeight !== video.videoHeight) {
                        sourceWidth = video.videoWidth;
                        sourceHeight = video.videoHeight;
                        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
                    } else {
                        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, video);
                    }
                    let input = videoTexture;
                    if (cleanupStrength > 0) {
                        if (!deblockPass) {
                            deblockPass = pass(vs, deblock);
                            deblockStrength = gl.getUniformLocation(deblockPass.program, 'deblockStrength');
                            filtered = target();
                        }
                        prepareTarget(filtered, sourceWidth, sourceHeight);
                        gl.bindTexture(gl.TEXTURE_2D, input);
                        gl.useProgram(deblockPass.program);
                        gl.uniform2f(deblockPass.input, sourceWidth, sourceHeight);
                        gl.uniform1f(deblockStrength, cleanupStrength);
                        gl.drawArrays(gl.TRIANGLES, 0, 3);
                        input = filtered.image;
                    }
                    if (width !== sourceWidth || height !== sourceHeight) {
                        if (!scaled) scaled = target();
                        prepareTarget(scaled, width, height);
                        gl.bindTexture(gl.TEXTURE_2D, input);
                        gl.useProgram(upscale.program);
                        gl.uniform2f(upscale.input, sourceWidth, sourceHeight);
                        gl.uniform2f(upscale.output, width, height);
                        gl.drawArrays(gl.TRIANGLES, 0, 3);
                        input = scaled.image;
                    }
                    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                    gl.viewport(0, 0, width, height);
                    gl.bindTexture(gl.TEXTURE_2D, input);
                    gl.useProgram(sharpen.program);
                    gl.uniform2f(sharpen.input, width, height);
                    gl.uniform1f(sharpness, stops);
                    gl.uniform2f(ditherPhase, framePhase % 4, Math.floor(framePhase / 4));
                    gl.drawArrays(gl.TRIANGLES, 0, 3);
                    framePhase = (framePhase + 1) % 16;
                    if (gl.getError() !== gl.NO_ERROR) throw new Error('FSR rendering failed');
                },
                close
            };
        } catch (error) {
            close();
            throw error;
        }
    }

    root.FidelityFxFsr1 = { create };
}(window));
