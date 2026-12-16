package pk.mavin.printly

import android.Manifest
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private var wifiCallback: ConnectivityManager.NetworkCallback? = null
    private var pending: MethodChannel.Result? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "pk.mavin.printly/lan").setMethodCallHandler { call, result ->
            when (call.method) {
                // Sends this app's network traffic over Wi-Fi even while mobile data is on, so a
                // shop computer on the same router is reached when the router has no internet.
                "bindWifi" -> bindWifi(result)
                "unbind" -> { unbind(); result.success(true) }
                "permission" -> askLocalNetwork(result)
                else -> result.notImplemented()
            }
        }
    }

    private fun bindWifi(result: MethodChannel.Result) {
        val cm = getSystemService(ConnectivityManager::class.java)
        unbind()
        val request = NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build()
        var answered = false
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                cm.bindProcessToNetwork(network)
                if (!answered) { answered = true; runOnUiThread { result.success(true) } }
            }
            override fun onUnavailable() {
                if (!answered) { answered = true; runOnUiThread { result.success(false) } }
            }
        }
        wifiCallback = callback
        try {
            cm.requestNetwork(request, callback, 4000)
        } catch (e: Exception) {
            if (!answered) { answered = true; result.success(false) }
        }
    }

    private fun unbind() {
        val cm = getSystemService(ConnectivityManager::class.java)
        cm.bindProcessToNetwork(null)
        wifiCallback?.let { try { cm.unregisterNetworkCallback(it) } catch (_: Exception) {} }
        wifiCallback = null
    }

    /** Newer Android versions ask before an app talks to devices on the local network. */
    private fun askLocalNetwork(result: MethodChannel.Result) {
        val name = "android.permission.ACCESS_LOCAL_NETWORK"
        if (Build.VERSION.SDK_INT < 37 || checkSelfPermission(name) == PackageManager.PERMISSION_GRANTED) { result.success(true); return }
        pending = result
        requestPermissions(arrayOf(name), 4711)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 4711) { pending?.success(grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED); pending = null }
    }

    override fun onDestroy() { unbind(); super.onDestroy() }
}
