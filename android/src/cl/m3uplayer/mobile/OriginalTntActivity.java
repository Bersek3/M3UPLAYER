package cl.m3uplayer.mobile;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.SurfaceView;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.Arrays;
import org.videolan.libvlc.LibVLC;
import org.videolan.libvlc.Media;
import org.videolan.libvlc.MediaPlayer;

public final class OriginalTntActivity extends Activity {
    private static final String SOURCE = "http://181.78.79.131:8000/play/a0q9";
    private SurfaceView video;
    private TextView status;
    private Button playback;
    private LibVLC engine;
    private MediaPlayer player;
    private boolean failed;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_FULLSCREEN);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xff000000);
        video = new SurfaceView(this);
        root.addView(video, new FrameLayout.LayoutParams(-1, -1));

        status = new TextView(this);
        status.setTextColor(0xffffffff);
        status.setBackgroundColor(0xce141421);
        status.setPadding(20, 12, 20, 12);
        root.addView(status, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));

        LinearLayout controls = new LinearLayout(this);
        controls.setPadding(16, 8, 16, 8);
        controls.setBackgroundColor(0xce141421);
        Button back = new Button(this);
        back.setText("Volver a canales");
        back.setOnClickListener(view -> finish());
        controls.addView(back);
        playback = new Button(this);
        playback.setText("Pausar");
        playback.setOnClickListener(view -> {
            if (failed || player == null) {
                releasePlayer();
                openSignal();
            } else if (player.isPlaying()) {
                player.pause();
            } else {
                player.play();
            }
        });
        controls.addView(playback);
        root.addView(controls, new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.END));
        setContentView(root);
    }

    @Override protected void onStart() {
        super.onStart();
        openSignal();
    }

    private void openSignal() {
        failed = false;
        playback.setEnabled(false);
        status.setText("Conectando a TNT Sports · 1080i original");
        status.setVisibility(View.VISIBLE);
        try {
            engine = new LibVLC(this, Arrays.asList("--network-caching=2000", "--deinterlace=1", "--deinterlace-mode=yadif"));
            MediaPlayer active = new MediaPlayer(engine);
            player = active;
            active.getVLCVout().setVideoView(video);
            active.getVLCVout().attachViews();
            active.setVideoScale(MediaPlayer.ScaleType.SURFACE_BEST_FIT);
            Media media = new Media(engine, Uri.parse(SOURCE));
            try {
                media.setHWDecoderEnabled(false, false);
                active.setMedia(media);
            } finally {
                media.release();
            }
            active.setEventListener(event -> runOnUiThread(() -> {
                if (player != active) return;
                switch (event.type) {
                    case MediaPlayer.Event.Playing:
                        playback.setText("Pausar");
                        playback.setEnabled(true);
                        status.setVisibility(View.GONE);
                        break;
                    case MediaPlayer.Event.Paused:
                        playback.setText("Reproducir");
                        playback.setEnabled(true);
                        break;
                    case MediaPlayer.Event.EncounteredError:
                    case MediaPlayer.Event.EndReached:
                        showFailure();
                        break;
                }
            }));
            active.play();
        } catch (RuntimeException | LinkageError error) {
            releasePlayer();
            showFailure();
        }
    }

    private void showFailure() {
        failed = true;
        playback.setText("Reintentar");
        playback.setEnabled(true);
        status.setText("Se interrumpió la conexión con la señal original.");
        status.setVisibility(View.VISIBLE);
    }

    private void releasePlayer() {
        MediaPlayer active = player;
        player = null;
        if (active != null) {
            active.setEventListener(null);
            active.stop();
            active.getVLCVout().detachViews();
            active.release();
        }
        if (engine != null) {
            engine.release();
            engine = null;
        }
    }

    @Override protected void onStop() {
        releasePlayer();
        super.onStop();
    }
}
