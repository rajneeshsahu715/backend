import multer from "multer";
import path from "path";
import fs from "fs";

const uploadDir = "uploads";
if(!fs.existsSync(uploadDir)){
  fs.mkdirSync(uploadDir);
}

const storage = multer.diskStorage({
  destination: function (req, file, cb){
    cb(null, uploadDir);
  },

  filename: function (req, file, cb){
    const uniqueName = Date.now() + "-" + math.round(math.random()+ 1e9);
    cb(
      null, uniqueName + path.extname(file.originalname)
    )
  },
})

const fileFilter = (req, file, cb)=>{
  if(
    file.mimetype === "imagr/png" ||
    file.mimetype === "imagr/jpg" ||
    file.mimetype === "imagr/jpeg" ||
    file.mimetype === "imagr/webp" 
  ){
    cb (null, true);
  }else{
    cb(new Error("only image files are allowed"), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits:{
     fileSize: 5 * 1024 * 1024,
  },
});

export default upload;
