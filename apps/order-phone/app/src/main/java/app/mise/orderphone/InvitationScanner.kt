package app.mise.orderphone

import androidx.activity.ComponentActivity
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import com.google.zxing.BinaryBitmap
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.util.concurrent.Executors

internal class InvitationDecoder {
    private val reader = QRCodeReader()

    fun decode(bytes: ByteArray, rowStride: Int, width: Int, height: Int): Invitation {
        require(width in 1..rowStride && height > 0 &&
            (height - 1L) * rowStride + width <= bytes.size)
        val image = PlanarYUVLuminanceSource(bytes, rowStride, height, 0, 0, width, height, false)
        try {
            return Invitation.read(reader.decode(BinaryBitmap(HybridBinarizer(image))).text)
        } finally {
            reader.reset()
        }
    }
}

// The rear-camera preview stays on this phone. No images are written or sent.
internal class InvitationScanner(private val screen: ComponentActivity) {
    private val decoder = Executors.newSingleThreadExecutor()
    private var provider: ProcessCameraProvider? = null
    private var closed = false

    fun open(preview: PreviewView, receive: (Invitation?) -> Unit) {
        val camera = ProcessCameraProvider.getInstance(screen)
        val main = ContextCompat.getMainExecutor(screen)
        fun finish(result: Invitation?) {
            if (closed) return
            close()
            receive(result)
        }
        camera.addListener({
            if (closed) return@addListener
            try {
                val system = camera.get()
                provider = system
                val video = Preview.Builder().build()
                video.surfaceProvider = preview.surfaceProvider
                val analysis = ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
                val reader = InvitationDecoder()
                analysis.setAnalyzer(decoder) { frame ->
                    try {
                        val plane = frame.planes[0]
                        val buffer = plane.buffer
                        val bytes = ByteArray(buffer.remaining())
                        buffer.get(bytes)
                        val invitation = reader.decode(bytes, plane.rowStride, frame.width, frame.height)
                        main.execute { finish(invitation) }
                    } catch (_: ReaderException) {
                        // Wait for a clear QR image.
                    } catch (_: Exception) {
                        main.execute { finish(null) }
                    } finally {
                        frame.close()
                    }
                }
                system.bindToLifecycle(screen, CameraSelector.DEFAULT_BACK_CAMERA, video, analysis)
            } catch (_: Exception) {
                finish(null)
            }
        }, main)
    }

    fun close() {
        closed = true
        provider?.unbindAll()
        decoder.shutdown()
    }
}
