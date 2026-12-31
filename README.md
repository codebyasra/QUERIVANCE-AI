# 🚀  Queryvance AI
### ✨  Beyond Data. Toward Intelligence.

Queryvance AI is an AI-powered data intelligence platform that helps users analyze datasets, perform SQL operations, generate visualizations, and extract insights from documents using natural language.

##  🌟 Features

- **Smart Dataset Upload:** Upload and manage CSV, XLS and XLSX datasets.
- **AI Data Analyst:** Analyze datasets using natural language.
- **SQL Workspace:** Execute SQL operations and convert natural language into SQL.
- **Data Visualization:** Generate interactive charts and explore insights.
- **Document Intelligence:** Get AI-powered answers from uploaded documents.
- **Reports:** Generate analytical insights and summaries.
- **Project Workspace:** Organize datasets and analysis within projects.

## 🛠️ Tools & Technologies

- **Frontend:** HTML, CSS, JavaScript
- **Backend:** Python, FastAPI
- **Database:** SQLite
- **Data Processing:** Pandas, NumPy
- **Data Querying:** SQL, DuckDB
- **AI Integration:** Large Language Models (LLMs), Prompt Engineering
- **Development Tools:** VS Code, Git, GitHub, Antigravity
- **Deployment:** Vercel, Render

## 🌐 Live Application

https://querivanceai.vercel.app/

## 🤝 Connect With Me

- Email: [asrafathima1133@gmail.com]
- GitHub: https://github.com/codebyasra/QUERIVANCE-AI
- LinkedIn: [https://www.linkedin.com/in/masulaasrafathima]

---

**Queryvance AI – Beyond Data. Toward Intelligence.**

## MongoDB Atlas migration and deployment

The existing local SQLite files and `backend/uploads` directory are the migration source. The migration command opens SQLite in read-only mode and leaves all source files in place. It copies account records, projects and workflow runs, stored datasets, workspace state, and SQL workspace sessions into MongoDB. Source dataset files are stored in the `dataset_files` GridFS bucket.

1. Create a MongoDB Atlas database user and cluster, allow the Render service's outbound access (or temporarily use `0.0.0.0/0`), and copy the SRV connection string.
2. From `backend`, set `MONGODB_URI` and optionally `MONGODB_DATABASE=queryvance_ai`, then run `python -m scripts.migrate_sqlite_to_mongodb`. The script pings Atlas, copies existing stores, verifies record counts and GridFS file hashes, and does not delete local data.
3. Deploy the backend on Render with `MONGODB_URI`, `MONGODB_DATABASE`, `AUTH_SECRET_KEY`, `FRONTEND_ORIGINS`, and `FRONTEND_URL`. No persistent disk is used. Keep the generated `AUTH_SECRET_KEY` stable across deploys.
4. On Vercel, set `VITE_API_BASE_URL` to the Render service URL, `VITE_BACKEND_CONNECTED=true`, and `VITE_DEMO_MODE=false`. Add the final Vercel origin to Render's `FRONTEND_ORIGINS`, then redeploy the Render service.

To push the reviewed changes, use `git add` for the intended files, `git commit`, then `git push`. Do not add `.env` files, SQLite databases, or uploaded files.
