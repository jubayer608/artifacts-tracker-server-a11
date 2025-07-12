require('dotenv').config()
const express = require('express')
const cors = require('cors')
const app = express();
const port = process.env.PORT || 3000;
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const admin = require('firebase-admin');


// Initialize Firebase Admin
const decoded = Buffer.from(process.env.FB_SERVICE_KEY,'base64').toString('utf8')
const serviceAccount = JSON.parse(decoded);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

// Middleware
app.use(cors());
app.use(express.json());


const verifyToken = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).send({ message: 'Unauthorized: Missing Token' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = await admin.auth().verifyIdToken(token);
    req.decodedUser = decoded;
    next();
  } catch (error) {
    return res.status(403).send({ message: 'Forbidden: Invalid Token' });
  }
};

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.akopiuj.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});

async function run() {
  try {
    await client.connect();
    const artifactsCollection = client.db('artifacts_db').collection('artifacts');
    const likedArtifactsCollection = client.db('artifacts_db').collection('liked_artifacts');

    //Public GET
    app.get('/artifacts', async (req, res) => {
      const search = req.query.search || '';
      const query = search ? { name: { $regex: search, $options: 'i' } } : {};
      try {
        const result = await artifactsCollection.find(query).toArray();
        res.send(result);
      } catch (err) {
        res.status(500).send({ error: 'Failed to fetch artifacts' });
      }
    });

    app.get('/featured-artifacts', async (req, res) => {
      const topLiked = await artifactsCollection.find({})
        .sort({ likeCount: -1 })
        .limit(6)
        .toArray();
      res.send(topLiked);
    });

    app.get('/artifacts/:id', async (req, res) => {
      const id = req.params.id;
      if (!ObjectId.isValid(id)) return res.status(400).send({ message: 'Invalid ID' });
      const artifact = await artifactsCollection.findOne({ _id: new ObjectId(id) });
      if (!artifact) return res.status(404).send({ message: 'Artifact not found' });
      res.send(artifact);
    });

    
    app.get('/my-artifacts/:email', verifyToken, async (req, res) => {
      const decodedEmail = req.decodedUser.email;
      const paramEmail = req.params.email;

      if (decodedEmail !== paramEmail) {
        return res.status(403).send({ message: 'Forbidden: Email mismatch' });
      }

      try {
        const result = await artifactsCollection.find({ adderEmail: paramEmail }).toArray();
        res.send(result);
      } catch (err) {
        res.status(500).send({ message: 'Failed to fetch user artifacts' });
      }
    });

    app.post('/artifacts', verifyToken, async (req, res) => {
      try {
        const artifact = req.body;
        const requiredFields = [
          'name', 'image', 'type', 'historicalContext', 'description',
          'createdAt', 'discoveredAt', 'discoveredBy', 'location',
          'adderName', 'adderEmail'
        ];

        const missing = requiredFields.filter(field => !artifact[field]);
        if (missing.length > 0) {
          return res.status(400).send({ message: `Missing fields: ${missing.join(', ')}` });
        }

        artifact.likeCount = 0;
        const result = await artifactsCollection.insertOne(artifact);
        res.status(201).send({ message: 'Artifact added successfully!', insertedId: result.insertedId });
      } catch (err) {
        res.status(500).send({ message: 'Failed to add artifact' });
      }
    });

    app.patch('/artifacts/:id', verifyToken, async (req, res) => {
      const id = req.params.id;
      const updatedData = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).send({ message: 'Invalid artifact ID' });
      }

      try {
        const existingArtifact = await artifactsCollection.findOne({ _id: new ObjectId(id) });
        if (!existingArtifact) {
          return res.status(404).send({ message: 'Artifact not found' });
        }

        const updateFields = {
          name: updatedData.name,
          image: updatedData.image,
          type: updatedData.type,
          historicalContext: updatedData.historicalContext,
          createdAt: updatedData.createdAt,
          discoveredAt: updatedData.discoveredAt,
          discoveredBy: updatedData.discoveredBy,
          location: updatedData.location,
          likeCount: existingArtifact.likeCount || 0,
          adderName: existingArtifact.adderName,
          adderEmail: existingArtifact.adderEmail
        };

        const result = await artifactsCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: updateFields }
        );

        res.send({ message: 'Artifact updated successfully', modifiedCount: result.modifiedCount });
      } catch (error) {
        res.status(500).send({ message: 'Failed to update artifact' });
      }
    });

    app.delete('/artifacts/:id', verifyToken, async (req, res) => {
      const id = req.params.id;
      if (!ObjectId.isValid(id)) return res.status(400).send({ message: 'Invalid ID' });

      try {
        const result = await artifactsCollection.deleteOne({ _id: new ObjectId(id) });
        res.send(result);
      } catch (err) {
        res.status(500).send({ message: 'Failed to delete artifact' });
      }
    });

    app.patch('/artifacts/:id/like', verifyToken, async (req, res) => {
      const id = req.params.id;
      const { liked } = req.body;

      if (!ObjectId.isValid(id)) return res.status(400).send({ message: 'Invalid artifact ID' });

      try {
        const artifact = await artifactsCollection.findOne({ _id: new ObjectId(id) });
        if (!artifact) return res.status(404).send({ message: 'Artifact not found' });

        const newLikeCount = liked ? artifact.likeCount + 1 : Math.max(artifact.likeCount - 1, 0);

        const updatedArtifact = await artifactsCollection.findOneAndUpdate(
          { _id: new ObjectId(id) },
          { $set: { likeCount: newLikeCount } },
          { returnDocument: 'after' }
        );

        res.send(updatedArtifact.value);
      } catch (error) {
        res.status(500).send({ message: 'Failed to update like count' });
      }
    });



app.post('/liked-artifacts', verifyToken, async (req, res) => {
  const likedData = req.body;

  try {
    
    const artifactObjectId = new ObjectId(likedData.artifactId);

    const exists = await likedArtifactsCollection.findOne({
      artifactId: artifactObjectId,
      userEmail: likedData.userEmail,
    });

    if (exists) {
      return res.status(400).send({ message: 'Already liked by this user' });
    }

 
    likedData.artifactId = artifactObjectId;

    const result = await likedArtifactsCollection.insertOne(likedData);
    res.send(result);
  } catch (err) {
    console.error(err);
    res.status(500).send({ message: 'Failed to like artifact' });
  }
});

    app.get('/liked-artifacts/:email', verifyToken, async (req, res) => {
      const decodedEmail = req.decodedUser.email;
      const paramEmail = req.params.email;

      if (decodedEmail !== paramEmail) {
        return res.status(403).send({ message: 'Forbidden: Email mismatch' });
      }

      try {
        const likedItems = await likedArtifactsCollection.find({ userEmail: paramEmail }).toArray();
        const ids = likedItems.map(item => new ObjectId(item.artifactId));
        const artifacts = await artifactsCollection.find({ _id: { $in: ids } }).toArray();
        res.send(artifacts);
      } catch (err) {
        res.status(500).send({ message: 'Failed to fetch liked artifacts' });
      }
    });


    app.post('/liked-artifacts/unlike', verifyToken, async (req, res) => {
  const { artifactId, userEmail } = req.body;

  if (!artifactId || !userEmail) {
    return res.status(400).send({ message: 'Missing artifactId or userEmail' });
  }

  const decodedEmail = req.decodedUser?.email;

  if (decodedEmail !== userEmail) {
    return res.status(403).send({ message: 'Forbidden: Email mismatch' });
  }

  try {
    const result = await likedArtifactsCollection.deleteOne({ artifactId, userEmail });

    if (result.deletedCount === 0) {
      return res.status(404).send({ message: 'No like found to remove' });
    }

    res.send({ message: 'Unliked successfully', deletedCount: result.deletedCount });
  } catch (err) {
    res.status(500).send({ message: 'Failed to unlike artifact' });
  }
});


    // await client.db("admin").command({ ping: 1 });
    // console.log("✅ Connected to MongoDB!");
  } finally {
    // await client.close();
  }
}
run().catch(console.dir);

app.get('/', (req, res) => {
  res.send('Artifact tracker is Cooking')
});

app.listen(port, () => {
  console.log(`Artifact tracker server running on port ${port}`);
});
