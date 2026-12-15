package app.mise.orderphone

import org.junit.Assert.*
import org.junit.Test

class AttendanceAddressTest {
    private val shop = Shop("https://api.example.test", "sb_publishable_fixture")
    private val site = "https://shop.example.test/mise/app/"
    private val setup = "#mise-shift=48c169ff7d41ac63abc606a81380543529715c46581b1bb07eef7d186393b046"

    @Test fun matchesTheBrowserWithoutEmbeddingAnyShopCredential() {
        val address = AttendanceAddress(site + setup)
        val visit = "0".repeat(26)
        val link = address.link(shop, visit)
        assertEquals(site + "screen/check-in?flags=staffTeam&visit=" + visit +
            "#mise-check-in=c554e6c05322591bfb2e0f3f1ac9c637e028e334f5f898690d0e78d9f94d387e", link)
        assertFalse(link.contains(shop.apiUrl) || link.contains(shop.publishableKey) || link.contains(setup))
        assertNotEquals(address.link(shop), address.link(shop))
        assertEquals(link, address.link(Shop("https://API.example.test:443", shop.publishableKey), visit))
        assertNotEquals(link, address.link(Shop(shop.apiUrl,"sb_publishable_other"), visit))
        assertEquals("https://example.test:8443/app/", AttendanceAddress("https://example.test:8443/app/" + setup).site)
        assertThrows(IllegalArgumentException::class.java) { address.link(shop,"bad") }
    }

    @Test fun onlyAcceptsTheCompleteHttpsScreenAddress() {
        for (value in listOf("http://shop.test/app/", "https://name@shop.test/app/", "https://shop.test/app/?pin=x",
                "https://shop.test/app/../app/", "https://shop.test/%2e/app/", "https://shop.test//app/",
                "https://shop.test/app", "https://shop.test/screen/", "https://shop.test:99:80/app/",
                "https://shop.test:0/app/", "https://shop.test\\@other.test/app/", "https://shop.test/#bad",
                "https://shop.test:65536/app/", "https://shop.test/" + "a".repeat(940) + "/app/")) {
            assertTrue(runCatching { AttendanceAddress(value + setup) }.isFailure)
        }
        for (suffix in listOf("", "#mise-shift=xyz", setup + "f", setup.replace("shift","screen"), setup.uppercase())) {
            assertTrue(runCatching { AttendanceAddress(site + suffix) }.isFailure)
        }
    }
}
