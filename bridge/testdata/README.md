Arquivos de teste gerados com ffmpeg (4 s, 64x48, h264 + aac):

    G="-f lavfi -i testsrc=size=64x48:rate=10:duration=4 -f lavfi -i sine=frequency=440:duration=4 -c:v libx264 -preset ultrafast -g 10 -pix_fmt yuv420p -c:a aac -b:a 32k -shortest"
    ffmpeg -y $G -movflags +faststart sample.mp4
    ffmpeg -y $G -f hls -hls_time 2 -hls_list_size 0 -hls_segment_filename 'hls/seg%d.ts' hls/index.m3u8
