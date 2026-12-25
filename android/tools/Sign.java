import com.android.apksig.ApkSigner;
import com.android.apksig.ApkVerifier;
import java.io.File;
import java.io.FileInputStream;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.Collections;

/** Sign.java in.apk out.apk keystore.p12 (password in the KEY_PASS variable), then checks the result. */
public class Sign {
    public static void main(String[] a) throws Exception {
        char[] pass = System.getenv("KEY_PASS").toCharArray();
        KeyStore ks = KeyStore.getInstance("PKCS12");
        try (FileInputStream in = new FileInputStream(a[2])) { ks.load(in, pass); }
        String alias = ks.aliases().nextElement();
        ApkSigner.SignerConfig c = new ApkSigner.SignerConfig.Builder("app", (PrivateKey) ks.getKey(alias, pass),
                Collections.singletonList((X509Certificate) ks.getCertificate(alias))).build();
        new ApkSigner.Builder(Collections.singletonList(c)).setInputApk(new File(a[0])).setOutputApk(new File(a[1]))
                .setV1SigningEnabled(true).setV2SigningEnabled(true).setV3SigningEnabled(true).build().sign();
        ApkVerifier.Result r = new ApkVerifier.Builder(new File(a[1])).build().verify();
        if (!r.isVerified()) throw new IllegalStateException("Signature check failed: " + r.getErrors());
        System.out.println("Signed: v1=" + r.isVerifiedUsingV1Scheme() + " v2=" + r.isVerifiedUsingV2Scheme() + " v3=" + r.isVerifiedUsingV3Scheme());
    }
}
